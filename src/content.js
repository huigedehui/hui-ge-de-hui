// =========================================================================
// 晖哥的晖 — Content Script
// 负责：透明浮动面板、键盘快捷键、抓取 HTML、API 通信、自动点击答案
// =========================================================================

(function() {
    'use strict';

    const API_BASE = 'http://localhost:3000';

    // ========== 状态 ==========
    let state = {
        answers: null,        // 后端返回的匹配结果
        results: null,        // 原始 API 数据
        isProcessing: false,
        panel: null,
        statusPopup: null,
    };

    // ========== 样式（半透明磨砂玻璃效果） ==========
    const STYLES = `
        #hg-overlay {
            position: fixed; top: 12px; right: 12px; z-index: 2147483647;
            width: 140px;
            background: rgba(0, 0, 0, 0.18);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border-radius: 18px;
            padding: 8px 10px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            color: rgba(255,255,255,0.85);
            font-size: 10px;
            border: 1px solid rgba(255,255,255,0.06);
            box-shadow: 0 4px 12px rgba(0,0,0,0.08);
            user-select: none;
            pointer-events: auto;
            transition: opacity 0.3s;
        }
        #hg-overlay .row {
            display: flex; justify-content: space-between; margin: 1px 0;
            font-size: 9px; opacity: 0.65;
        }
        #hg-overlay .row .val { font-weight: 500; opacity: 1; }
        #hg-overlay .hint {
            margin-top: 4px; padding-top: 4px; border-top: 1px solid rgba(255,255,255,0.06);
            font-size: 8px; opacity: 0.4; text-align: center;
        }
        #hg-overlay .hint .k {
            background: rgba(255,255,255,0.08); padding: 0 4px; border-radius: 4px;
            margin: 0 1px;
        }
        #hg-status-popup {
            position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
            z-index: 2147483647;
            background: rgba(0, 0, 0, 0.45);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            color: #fff; padding: 8px 18px; border-radius: 18px;
            font-size: 13px; font-weight: 300; letter-spacing: 1px;
            display: none; pointer-events: none;
        }
        #hg-progress {
            position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
            z-index: 2147483647;
            background: rgba(0, 0, 0, 0.35);
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            color: #fff; padding: 3px 10px; border-radius: 12px;
            font-size: 10px; font-weight: 300; display: none;
        }
    `;

    // ========== 从 storage 读取模式并更新标签 ==========
    function updateModeTag() {
        const tag = document.getElementById('hg-mode-tag');
        if (!tag) return;
        try {
            chrome.storage.local.get('hg_active_mode', (result) => {
                const mode = result.hg_active_mode;
                if (mode === 'juwang') {
                    tag.textContent = '局网';
                    tag.style.background = 'rgba(82,196,26,0.25)';
                } else {
                    tag.textContent = '职教';
                    tag.style.background = 'rgba(22,119,255,0.25)';
                }
            });
        } catch (_) {
            tag.textContent = '职教';
        }
    }

    // ========== 监听 storage 变化（popup 切换时实时更新） ==========
    function watchStorage() {
        try {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === 'local' && changes.hg_active_mode) {
                    updateModeTag();
                }
            });
        } catch (_) { /* 无 storage 权限时静默忽略 */ }
    }

    // ========== 初始化 ==========
    function init() {
        injectStyles();
        createPanel();
        createStatusPopup();
        createProgressBar();
        updateModeTag();
        watchStorage();
        bindKeyboard();
        listenPopup();
    }

    function injectStyles() {
        const style = document.createElement('style');
        style.textContent = STYLES;
        document.head.appendChild(style);
    }

    function createPanel() {
        if (document.getElementById('hg-overlay')) return;
        state.panel = document.createElement('div');
        state.panel.id = 'hg-overlay';
        state.panel.innerHTML = `
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <h3 style="margin:0;font-size:13px;font-weight:500;opacity:0.85;letter-spacing:1px;">🛡️ 晖哥的晖</h3>
                <span id="hg-mode-tag" style="font-size:8px;padding:1px 6px;border-radius:6px;background:rgba(22,119,255,0.25);color:rgba(255,255,255,0.65);font-weight:400;">职教</span>
            </div>
            <div class="row"><span>源码</span><span class="val" id="hg-st-html">-</span></div>
            <div class="row"><span>答案</span><span class="val" id="hg-st-answer">-</span></div>
            <div class="row"><span>题目</span><span class="val" id="hg-st-count">0</span></div>
            <div class="hint"><span class="k">-</span> 获取源码 <span class="k">+</span> 自动答题</div>
        `;
        document.body.appendChild(state.panel);
    }

    function createStatusPopup() {
        state.statusPopup = document.createElement('div');
        state.statusPopup.id = 'hg-status-popup';
        state.statusPopup.textContent = '就绪';
        document.body.appendChild(state.statusPopup);
    }

    function createProgressBar() {
        state.progressBar = document.createElement('div');
        state.progressBar.id = 'hg-progress';
        document.body.appendChild(state.progressBar);
    }

    // ========== 键盘监听 ==========
    function bindKeyboard() {
        document.addEventListener('keydown', (e) => {
            // 小键盘 - 或 - 键：获取源码并解析
            if (e.key === '-' || e.code === 'NumpadSubtract') {
                e.preventDefault();
                fetchAndParse();
            }
            // 小键盘 + 或 + 键：开始自动答题
            else if (e.key === '+' || e.code === 'NumpadAdd') {
                e.preventDefault();
                startAutoAnswer();
            }
        });
    }

    // ========== Popup 消息监听 ==========
    function listenPopup() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            if (request.action === 'exam-zhijiao') {
                // popup 点击职教答题 = 执行 fetch + auto-click 两步
                (async () => {
                    const r1 = await fetchAndParse();
                    if (r1 && r1.success) {
                        const r2 = await startAutoAnswer();
                        sendResponse(r2);
                    } else {
                        sendResponse(r1 || { success: false, message: '获取源码失败' });
                    }
                })();
                return true;
            }
            if (request.action === 'exam-juwang') {
                (async () => {
                    const r1 = await fetchAndParse();
                    if (r1 && r1.success) {
                        const r2 = await startAutoAnswer();
                        sendResponse(r2);
                    } else {
                        sendResponse(r1 || { success: false, message: '获取源码失败' });
                    }
                })();
                return true;
            }
        });
    }

    // =========================================================================
    // 第一步：- 键 — 获取源码并解析
    // =========================================================================
    async function fetchAndParse() {
        if (state.isProcessing) return;
        state.isProcessing = true;
        updateStatus('html', '获取中...');

        try {
            const html = document.documentElement.outerHTML;
            const response = await fetch(API_BASE + '/api/parse-and-match', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ htmlContent: html }),
            });
            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'API 请求失败');

            state.results = data;
            state.answers = data.results;

            updateStatus('html', '✓ 已获取');
            updateStatus('answer', '✓ 已解析 (' + data.matched + '/' + data.total + ')');
            updateCount(data.total);

            showStatusPopup('题库就绪 ' + data.total + ' 题');
            console.log('解析完成，共', data.total, '题，匹配', data.matched, '题');

            state.isProcessing = false;
            return { success: true, total: data.total, matched: data.matched };

        } catch (err) {
            updateStatus('html', '✗ 失败');
            console.error('获取失败:', err);
            showStatusPopup('❌ 获取失败');
            state.isProcessing = false;
            return { success: false, message: err.message };
        }
    }

    // =========================================================================
    // 第二步：+ 键 — 开始自动答题
    // =========================================================================
    async function startAutoAnswer() {
        if (!state.answers || state.answers.length === 0) {
            showStatusPopup('请先按 - 获取源码');
            return { success: false, message: '请先按 - 获取源码' };
        }
        if (state.isProcessing) return;
        state.isProcessing = true;

        updateStatus('answer', '答题中...');
        state.progressBar.style.display = 'block';

        let successCount = 0;
        let failCount = 0;

        for (let i = 0; i < state.answers.length; i++) {
            const r = state.answers[i];
            state.progressBar.textContent = `答题中: ${i + 1}/${state.answers.length}`;

            if (!r.answer) {
                failCount++;
                continue;
            }

            try {
                const ok = await clickAnswer(i, r);
                if (ok) successCount++;
                else failCount++;
                await sleep(80);
            } catch (err) {
                failCount++;
            }
        }

        state.progressBar.style.display = 'none';
        updateStatus('answer', `完成(${successCount}/${successCount + failCount})`);
        state.isProcessing = false;

        showStatusPopup(`答题完成！成功 ${successCount} 题`);

        return { success: true, successCount, failCount, total: state.answers.length };
    }

    // =========================================================================
    // 点击正确答案（与旧脚本逻辑一致）
    // =========================================================================
    async function clickAnswer(index, result) {
        const allTis = document.querySelectorAll('.ti');
        if (index >= allTis.length) {
            console.warn(`索引越界 ${index}/${allTis.length}`);
            return false;
        }
        const ti = allTis[index];
        const answer = result.answer;
        const type = result.type;

        if (type === 'single-choice' || type === 'true-false') {
            const target = type === 'true-false'
                ? (answer === '对' || answer === '正确' || answer === 'true' ? 'A' : 'B')
                : answer.trim().toUpperCase();

            const labels = ti.querySelectorAll('label.ant-radio-wrapper');
            for (const label of labels) {
                const radio = label.querySelector('input[type="radio"]');
                if (radio && radio.value.toUpperCase() === target) {
                    label.click();
                    await sleep(80);
                    return true;
                }
            }
            const radios = ti.querySelectorAll('input[type="radio"]');
            for (const r of radios) {
                if (r.value.toUpperCase() === target) {
                    r.click();
                    r.dispatchEvent(new Event('change', { bubbles: true }));
                    await sleep(80);
                    return true;
                }
            }
            return false;
        }

        if (type === 'multi-choice') {
            const answers = answer.split(/[,，]/).map(a => a.trim().toUpperCase());
            const labels = ti.querySelectorAll('label.ant-checkbox-wrapper');
            let clicked = 0;
            for (const a of answers) {
                for (const label of labels) {
                    const cb = label.querySelector('input[type="checkbox"]');
                    if (cb && cb.value.toUpperCase() === a) {
                        label.click();
                        await sleep(50);
                        clicked++;
                        break;
                    }
                }
            }
            await sleep(100);
            return clicked > 0;
        }

        if (type === 'short-answer' || type === 'fill-blank') {
            const input = ti.querySelector('textarea, input[type="text"]');
            if (input) {
                input.value = answer;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                await sleep(80);
                return true;
            }
            return false;
        }

        return false;
    }

    // ========== 工具函数 ==========
    function updateStatus(type, value) {
        const el = document.getElementById('hg-st-' + type);
        if (el) el.textContent = value;
    }

    function updateCount(value) {
        const el = document.getElementById('hg-st-count');
        if (el) el.textContent = value;
    }

    function showStatusPopup(text) {
        if (!state.statusPopup) return;
        state.statusPopup.textContent = text;
        state.statusPopup.style.display = 'block';
        setTimeout(() => { state.statusPopup.style.display = 'none'; }, 2000);
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // ========== 启动 ==========
    if (document.readyState === 'complete') {
        init();
    } else {
        window.addEventListener('load', init);
    }

})();
