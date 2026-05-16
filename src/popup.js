// =========================================================================
// 晖哥的晖 — Popup
// 负责：模式切换（职教/局网）、持久化、向 content script 发送命令
// =========================================================================

document.addEventListener('DOMContentLoaded', () => {
  const items = {
    zhijiao: document.getElementById('itemZhijiao'),
    juwang: document.getElementById('itemJuwang'),
  };
  const toggles = {
    zhijiao: document.getElementById('togZhijiao'),
    juwang: document.getElementById('togJuwang'),
  };
  const statusBar = document.getElementById('statusBar');
  const statusMessage = document.getElementById('statusMessage');
  const statusDetails = document.getElementById('statusDetails');

  const MODE_KEY = 'hg_active_mode';

  // ========== 恢复上次激活的模式 ==========
  chrome.storage.local.get(MODE_KEY, (result) => {
    const saved = result[MODE_KEY];
    // 默认职教，如果有保存值且有效则用保存值
    activateMode(saved === 'juwang' ? 'juwang' : 'zhijiao', false);
  });

  // ========== 切换逻辑：互斥，只有一个能开 ==========
  function activateMode(mode, save = true) {
    const isZhijiao = mode === 'zhijiao';

    // checkbox 状态
    toggles.zhijiao.checked = isZhijiao;
    toggles.juwang.checked = !isZhijiao;

    // 容器高亮
    items.zhijiao.classList.toggle('active', isZhijiao);
    items.juwang.classList.toggle('active', !isZhijiao);

    if (save) {
      chrome.storage.local.set({ [MODE_KEY]: mode });
    }
  }

  // ========== 点击任意 toggle-item 切换 ==========
  items.zhijiao.addEventListener('click', (e) => {
    // 防止点到内部 label/input 导致重复触发
    if (e.target.closest('.toggle-switch')) return;
    if (toggles.zhijiao.checked) return; // 已激活则不变
    activateMode('zhijiao');
  });

  items.juwang.addEventListener('click', (e) => {
    if (e.target.closest('.toggle-switch')) return;
    if (toggles.juwang.checked) return;
    activateMode('juwang');
  });

  // 直接点击 switch 也走互斥逻辑
  toggles.zhijiao.addEventListener('change', () => {
    if (toggles.zhijiao.checked) {
      activateMode('zhijiao');
    } else if (!toggles.juwang.checked) {
      // 不允许全部关闭，回弹
      activateMode('zhijiao');
    }
  });

  toggles.juwang.addEventListener('change', () => {
    if (toggles.juwang.checked) {
      activateMode('juwang');
    } else if (!toggles.zhijiao.checked) {
      activateMode('juwang');
    }
  });

  // ========== 执行答题 ==========
  async function executeMode(mode) {
    const modeName = mode === 'zhijiao' ? '职教' : '局网';
    const actionKey = mode === 'zhijiao' ? 'exam-zhijiao' : 'exam-juwang';

    setStatus('loading', `⏳ ${modeName}答题中...`);

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) {
        setStatus('error', '❌ 无法获取当前标签页');
        return;
      }

      const response = await chrome.tabs.sendMessage(tab.id, { action: actionKey });

      if (!response || !response.success) {
        setStatus('error', '❌ ' + (response?.message || '无响应'));
        return;
      }

      const s = response;
      let html = `✅ 完成！成功 ${s.successCount} 题`;
      if (s.failCount > 0) html += `，失败 ${s.failCount} 题`;

      let detailHtml = `<div class="stat"><span>总题数</span><span>${s.total}</span></div>`;
      detailHtml += `<div class="stat"><span>已匹配</span><span>${s.matched}</span></div>`;
      detailHtml += `<div class="stat"><span style="color:#73d13d">✅ 成功点击</span><span style="color:#73d13d">${s.successCount}</span></div>`;
      if (s.failCount > 0) {
        detailHtml += `<div class="stat"><span style="color:#ff7875">❌ 失败</span><span style="color:#ff7875">${s.failCount}</span></div>`;
      }

      if (s.details) {
        const fails = s.details.filter(d => d.status.includes('❌'));
        if (fails.length > 0) {
          detailHtml += '<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.08);font-size:10px;color:#ff7875">失败题目：';
          fails.slice(0, 5).forEach(d => {
            detailHtml += `<div>第${d.num}题 ${d.status}${d.answer ? ' ('+d.answer+')' : ''}</div>`;
          });
          if (fails.length > 5) detailHtml += `<div>...共${fails.length}题失败</div>`;
          detailHtml += '</div>';
        }
      }

      setStatus('success', html, detailHtml);

    } catch (err) {
      if (err.message.includes('Receiving end does not exist')) {
        setStatus('error', '❌ 请先在考试页面刷新后重试');
      } else {
        setStatus('error', '❌ ' + err.message);
      }
    }
  }

  // ========== 快捷键监听当前激活模式 ==========
  document.addEventListener('keydown', (e) => {
    // Enter / Space — 用当前激活模式执行
    if (e.key === 'Enter' && !e.repeat) {
      const activeMode = toggles.zhijiao.checked ? 'zhijiao' : 'juwang';
      executeMode(activeMode);
    }
  });

  // ========== 空点击启动 ==========
  // 点击空白区域（非 toggle 项）也执行当前模式
  document.body.addEventListener('click', (e) => {
    if (e.target.closest('.toggle-item') || e.target.closest('.toggle-switch') || e.target.closest('.status-bar') || e.target.closest('.shortcut-hint') || e.target.closest('.footer') || e.target.closest('.header')) return;
    const activeMode = toggles.zhijiao.checked ? 'zhijiao' : 'juwang';
    executeMode(activeMode);
  });

  // ========== 状态栏 ==========
  function setStatus(type, message, details) {
    statusBar.className = 'status-bar active ' + type;
    statusMessage.innerHTML = message;
    statusDetails.innerHTML = details || '';
  }

  // ========== 初始化提示：点击即可执行 ==========
  setTimeout(() => {
    const activeMode = toggles.zhijiao.checked ? '职教' : '局网';
    setStatus('loading', `💡 点击任意空白处执行「${activeMode}答题」`);
    setTimeout(() => {
      statusBar.className = 'status-bar';
    }, 2000);
  }, 300);
});
