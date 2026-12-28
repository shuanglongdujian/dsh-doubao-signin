const CARD_CSS = `
.dsm-doubao-signin-card{
  --dsm-doubao-signin-surface:var(--dsw-alias-bg-layer-1,#17181b);
  display:flex;flex-direction:column;gap:14px;margin:0;padding:12px 0 6px;
  color:var(--dsw-alias-label-primary,#e6e6e6);
  font-size:13px;line-height:1.5;
}
.dsm-doubao-signin-card[data-theme="light"]{
  --dsw-alias-bg-layer-1:#f7f8fa;
  --dsw-alias-bg-layer-2:#ffffff;
  --dsw-alias-bg-layer-3:#f1f3f7;
  --dsw-alias-border-l1:rgba(15,23,42,.10);
  --dsw-alias-border-l2:#d8dde6;
  --dsw-alias-label-primary:#111827;
  --dsw-alias-label-secondary:#374151;
  --dsw-alias-label-tertiary:#6b7280;
  --dsm-doubao-signin-surface:#f7f8fa;
  color:#111827;
}
.dsm-doubao-signin-card[data-theme="dark"]{
  --dsw-alias-bg-layer-1:#14161a;
  --dsw-alias-bg-layer-2:#1d2026;
  --dsw-alias-bg-layer-3:#262a33;
  --dsw-alias-border-l1:rgba(255,255,255,.10);
  --dsw-alias-border-l2:#343844;
  --dsw-alias-label-primary:#eceef2;
  --dsw-alias-label-secondary:#c4c8d1;
  --dsw-alias-label-tertiary:#8e95a3;
  --dsm-doubao-signin-surface:#14161a;
  color:#eceef2;
}
.dsm-doubao-signin-head{
  display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;
  padding:14px 16px;border-radius:12px;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-head-copy{display:flex;flex-direction:column;gap:4px;flex:1;min-width:210px}
.dsm-doubao-signin-title{margin:0;font-size:16px;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-primary,#e6e6e6)}
.dsm-doubao-signin-desc{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#999)}
.dsm-doubao-signin-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsm-doubao-signin-badge{
  display:inline-flex;align-items:center;gap:5px;flex:none;
  padding:3px 10px;border-radius:999px;font-size:12px;font-weight:500;line-height:16px;
  color:var(--dsw-alias-brand-primary,#5686fe);
  background:rgba(86,134,254,.12);border:1px solid rgba(86,134,254,.32);
  white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;
}
.dsm-doubao-signin-badge-ok{
  color:var(--dsw-alias-state-success-primary,#22a06b);
  background:rgba(34,160,107,.12);border-color:rgba(34,160,107,.32);
}
.dsm-doubao-signin-badge-mute{
  color:var(--dsw-alias-label-secondary,#c6c9d0);
  background:rgba(127,127,127,.08);border-color:var(--dsw-alias-border-l2,#3a3d45);
}
.dsm-doubao-signin-badge-warn{
  color:#f0883e;
  background:rgba(240,136,62,.14);border-color:rgba(240,136,62,.36);
}
.dsm-doubao-signin-badge-fail{
  color:var(--dsw-alias-state-error-primary,#ef4444);
  background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.36);
}
.dsm-doubao-signin-badge-btn{cursor:pointer}
.dsm-doubao-signin-panels{
  position:sticky;top:-1px;z-index:2;display:flex;align-items:stretch;gap:4px;margin:0;
  border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
  background:var(--dsm-doubao-signin-surface,var(--dsw-alias-bg-layer-1,#17181b));
  overflow-x:auto;
}
.dsm-doubao-signin-panel-tab{
  appearance:none;font:inherit;cursor:pointer;border:0;background:transparent;
  padding:8px 12px;margin-bottom:-1px;border-bottom:2px solid transparent;
  color:var(--dsw-alias-label-tertiary,#999);font-size:13px;font-weight:600;line-height:20px;
  white-space:nowrap;transition:color .15s,border-color .15s;
}
.dsm-doubao-signin-panel-tab:hover:not(.dsm-doubao-signin-panel-tab-active){color:var(--dsw-alias-label-primary,#e6e6e6)}
.dsm-doubao-signin-panel-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#5686fe);outline-offset:1px}
.dsm-doubao-signin-panel-tab-active{color:var(--dsw-alias-label-primary,#e6e6e6);border-bottom-color:var(--dsw-alias-brand-primary,#5686fe)}
.dsm-doubao-signin-panel{display:flex;flex-direction:column;gap:14px;margin:0}
.dsm-doubao-signin-panel[hidden]{display:none!important}
.dsm-doubao-signin-section{display:flex;flex-direction:column;gap:10px;margin:0}
.dsm-doubao-signin-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0}
.dsm-doubao-signin-group-title{margin:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary,#e6e6e6)}
.dsm-doubao-signin-box{
  display:flex;flex-direction:column;gap:12px;padding:14px;border-radius:12px;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#c6c9d0)}
.dsm-doubao-signin-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#999)}
.dsm-doubao-signin-error{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#ef4444);white-space:pre-line}
.dsm-doubao-signin-kvlist{
  display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-kv{
  display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;
  border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
}
.dsm-doubao-signin-kv:first-child{border-top:0}
.dsm-doubao-signin-kv-copy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.dsm-doubao-signin-kv-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-tertiary,#999)}
.dsm-doubao-signin-kv-val{
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:18px;
  color:var(--dsw-alias-label-primary,#e6e6e6);overflow-wrap:anywhere;user-select:all;
}
.dsm-doubao-signin-wcard{
  display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:10px;
  background:var(--dsw-alias-bg-layer-1,#17181b);
  border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
}
.dsm-doubao-signin-pbar{height:5px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden}
.dsm-doubao-signin-pfill{height:100%;border-radius:999px;background:var(--dsw-alias-state-success-primary,#22a06b);transition:width .25s ease}
.dsm-doubao-signin-switchlist{
  display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-switchrow{
  display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0;
  border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
}
.dsm-doubao-signin-switchrow:first-child{border-top:0}
.dsm-doubao-signin-switchrow-copy{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.dsm-doubao-signin-switchrow-label{font-size:13px;font-weight:500;line-height:1.4;color:var(--dsw-alias-label-primary,#e6e6e6)}
.dsm-doubao-signin-switchrow-desc{font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary,#999)}
.dsm-doubao-signin-switch{display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer}
.dsm-doubao-signin-switch input{width:16px;height:16px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-brand-primary,#5686fe)}
.dsm-doubao-signin-fields{
  display:flex;flex-direction:column;margin:0;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-field{
  display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;margin:0;
  border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
}
.dsm-doubao-signin-field:first-child{border-top:0}
.dsm-doubao-signin-field-label{flex:1 1 160px;min-width:0;font-size:13px;font-weight:500;line-height:1.4}
.dsm-doubao-signin-field-control{flex:0 1 160px;min-width:110px;display:flex;justify-content:flex-end}
.dsm-doubao-signin-input{
  appearance:none;font:inherit;font-size:13px;line-height:20px;width:100%;text-align:right;
  padding:5px 10px;border-radius:8px;color:var(--dsw-alias-label-primary,#e6e6e6);
  background:var(--dsw-alias-bg-layer-1,#17181b);
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);
}
.dsm-doubao-signin-textarea{
  appearance:none;font:inherit;font-size:12px;line-height:18px;width:100%;text-align:left;resize:vertical;
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
  padding:8px 10px;border-radius:8px;color:var(--dsw-alias-label-primary,#e6e6e6);
  background:var(--dsw-alias-bg-layer-1,#17181b);
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);
}
.dsm-doubao-signin-table{
  display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow-x:auto;
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-table-row{
  display:grid;grid-template-columns:minmax(0,1fr) 54px 62px 66px 72px;align-items:center;gap:10px;
  padding:9px 14px;margin:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));font-size:12px;
}
.dsm-doubao-signin-table-row-creative{
  grid-template-columns:minmax(0,1fr) 64px 62px 72px;
}
.dsm-doubao-signin-table-head{
  border-top:0;background:rgba(127,127,127,.07);font-weight:600;color:var(--dsw-alias-label-secondary,#c6c9d0);
}
.dsm-doubao-signin-table-head .dsm-doubao-signin-table-name{
  font-size:12px;font-weight:600;color:inherit;
}
.dsm-doubao-signin-table-name{
  display:flex;align-items:baseline;gap:8px;min-width:0;overflow:hidden;
  font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary,#e6e6e6);
}
.dsm-doubao-signin-table-name-id{
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;
  color:var(--dsw-alias-label-tertiary,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}
.dsm-doubao-signin-table-meta{
  text-align:right;font-size:12px;color:var(--dsw-alias-label-tertiary,#999);white-space:nowrap;
}
.dsm-doubao-signin-task-row{
  display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
  padding:10px 14px;margin:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));font-size:12px;
}
.dsm-doubao-signin-task-row:first-child{border-top:0}
.dsm-doubao-signin-task-actions{display:flex;align-items:center;gap:10px;flex:none;margin-left:auto}
.dsm-doubao-signin-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0}
.dsm-doubao-signin-bar-status{flex:1 1 auto;min-width:0;font-size:12px;line-height:18px;
  color:var(--dsw-alias-label-tertiary,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-doubao-signin-bar-actions{display:flex;gap:8px;flex:none;margin-left:auto}
.dsm-doubao-signin-btn{
  appearance:none;font:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;
  padding:5px 12px;font-size:12px;line-height:18px;white-space:nowrap;transition:opacity .15s;
}
.dsm-doubao-signin-btn:hover:not(:disabled){opacity:.88}
.dsm-doubao-signin-btn:disabled{opacity:.4;cursor:default}
.dsm-doubao-signin-btn-outline{
  border-color:var(--dsw-alias-border-l2,#3a3d45);color:var(--dsw-alias-label-secondary,#c6c9d0);
  background:transparent;font-weight:500;
}
.dsm-doubao-signin-btn-primary{background:var(--dsw-alias-label-primary,#e6e6e6);color:var(--dsw-alias-bg-layer-3,#2a2c33);font-weight:600}
.dsm-doubao-capsule{
  appearance:none;display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 9px;
  border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.26));
  background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.10));
  color:var(--dsw-alias-label-secondary,#b8bcc6);font:inherit;font-size:11.5px;line-height:1;
  white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,color .15s;
}
.dsm-doubao-capsule:hover:not(:disabled){
  border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.45));
  color:var(--dsw-alias-label-primary,#e6e6e6);
}
.dsm-doubao-capsule:disabled{opacity:.6;cursor:default}
.dsm-doubao-capsule-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#8e929c)}
.dsm-doubao-capsule-dot.is-ok{background:#22c55e}
.dsm-doubao-capsule-dot.is-pending{background:#f59e0b}
.dsm-doubao-capsule-dot.is-err{background:#ef4444}
.dsm-doubao-capsule-sep{opacity:.38}
.dsm-doubao-capsule-tag{
  padding:2px 6px;border-radius:999px;font-size:10.5px;font-weight:600;
  background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16));
  color:var(--dsw-alias-label-primary,#e6e6e6);
}
.dsm-doubao-capsule-tag.is-action{background:rgba(245,158,11,.18);color:#f59e0b}
.dsm-doubao-capsule-tag.is-warn{background:rgba(240,136,62,.18);color:#f0883e}
`

const CARD_CSS_ID = 'dsh-doubao-signin/client.css'
if (typeof document !== 'undefined') {
  const existing = document.querySelector(`style[data-plugin-css="${CARD_CSS_ID}"]`)
  if (existing !== null) {
    existing.textContent = CARD_CSS
  } else {
    const styleTag = document.createElement('style')
    styleTag.dataset.plugin = 'dsh-doubao-signin'
    styleTag.dataset.pluginCss = CARD_CSS_ID
    styleTag.textContent = CARD_CSS
    document.head.appendChild(styleTag)
  }
}
