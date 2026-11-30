/// <reference types="@cloudflare/workers-types" />
/** 维护模式页面：从 ssr.ts 拆出，Worker 在 Astro 前台之前拦截，保证站长仍能登录后台。 */
import { escHtmlS } from "./util";

export function maintenancePage(settings: Record<string, string>): string {
  const title = settings.site_title || "AI Agent 博客";
  const text = settings.maintenance_text || "网站正在维护中，请稍后再访问。";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>维护中 - ${escHtmlS(title)}</title>
<meta name="robots" content="noindex" />
<style data-custom-css>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh;display:flex;align-items:center;justify-content:center}
.main-box{max-width:420px;width:90%;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:32px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.main-box h1{margin:0 0 8px;font-size:22px}
.main-box p{color:#94a3b8;margin:0 0 24px;line-height:1.6}
.login{display:none;margin-top:8px;text-align:left}
.login input{width:100%;box-sizing:border-box;margin:6px 0;padding:10px 12px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0}
.login button{width:100%;margin-top:8px;padding:10px;border:0;border-radius:8px;background:#3b82f6;color:#fff;cursor:pointer;font-size:14px}
.toggle{margin-top:18px;font-size:13px;color:#64748b;cursor:pointer;text-decoration:underline}
#msg{margin-top:10px;font-size:13px;min-height:18px}
</style>
</head>
<body>
<div class="main-box">
  <h1>🛠️ 维护中</h1>
  <p>${escHtmlS(text)}</p>
  <div class="toggle" id="toggle">管理员登录</div>
  <div class="login" id="login">
    <input id="u" placeholder="用户名" autocomplete="username" />
    <input id="p" type="password" placeholder="密码" autocomplete="current-password" />
    <button id="go">登录</button>
    <div id="msg"></div>
  </div>
</div>
<script>
document.getElementById('toggle').onclick=function(){var l=document.getElementById('login');l.style.display=l.style.display==='block'?'none':'block';};
document.getElementById('go').onclick=async function(){
  var u=document.getElementById('u').value.trim(),p=document.getElementById('p').value,m=document.getElementById('msg');
  if(!u||!p){m.style.color='#f87171';m.textContent='请输入用户名和密码';return;}
  m.style.color='#94a3b8';m.textContent='登录中…';
  try{
    var r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:p})});
    var d=await r.json().catch(function(){return{};});
    if(r.ok){m.style.color='#4ade80';m.textContent='登录成功，正在刷新…';setTimeout(function(){location.reload();},600);}
    else{m.style.color='#f87171';m.textContent=d.error||'登录失败';}
  }catch(e){m.style.color='#f87171';m.textContent='网络错误';}
};
</script>
</body>
</html>`;
}
