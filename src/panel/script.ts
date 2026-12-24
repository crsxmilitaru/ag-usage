const CUSTOM_TOOLTIP_SCRIPT = [
	'(function(){const tip=document.getElementById("custom-tooltip");if(!tip)return;let cur=null,pend=null,hTimer=null,wTimer=null,warm=false;',
	'function pos(t){const r=t.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight,m=8;let l=Math.max(m,Math.min(window.innerWidth-m-w,r.left+r.width/2-w/2)),top=r.top-h-6,pl="top";if(top<m){top=Math.min(Math.max(m,window.innerHeight-m-h),r.bottom+6);pl="bottom"}tip.style.left=Math.round(l)+"px";tip.style.top=Math.round(top)+"px";tip.setAttribute("data-placement",pl)}',
	'function hide(){clearTimeout(hTimer);hTimer=null;pend=null;if(!cur)return;cur.removeAttribute("aria-describedby");cur=null;tip.classList.remove("visible");tip.setAttribute("aria-hidden","true")}',
	'function show(t){pend=null;cur=t;tip.textContent="";const title=t.getAttribute("data-tooltip-title")||"",badge=t.getAttribute("data-tooltip-badge")||"",bc=t.getAttribute("data-tooltip-badge-class")||"",content=t.getAttribute("data-tooltip-content")||"",color=t.getAttribute("data-tooltip-color")||"";if(!title&&!content){hide();return}if(title||badge){const hd=document.createElement("div"),tw=document.createElement("div");hd.className="custom-tooltip-header";tw.className="custom-tooltip-title-wrap";if(color){const d=document.createElement("span");d.className="custom-tooltip-dot";d.style.backgroundColor=color;tw.appendChild(d)}if(title){const te=document.createElement("span");te.className="custom-tooltip-title";te.textContent=title;tw.appendChild(te)}hd.appendChild(tw);if(badge){const be=document.createElement("span");be.className="custom-tooltip-badge"+(bc?" "+bc:"");be.textContent=badge;hd.appendChild(be)}tip.appendChild(hd)}if(content){const bd=document.createElement("div"),ce=document.createElement("span");bd.className="custom-tooltip-body";ce.textContent=content;bd.appendChild(ce);tip.appendChild(bd)}pos(t);tip.classList.add("visible");tip.setAttribute("aria-hidden","false");t.setAttribute("aria-describedby","custom-tooltip")}',
	'function schedShow(t,imm){clearTimeout(hTimer);clearTimeout(wTimer);hTimer=wTimer=null;if(imm||warm){show(t);warm=true}else{pend=t;hTimer=setTimeout(()=>{hTimer=null;if(pend===t){show(t);warm=true}},100)}}',
	'function schedHide(){hide();clearTimeout(wTimer);wTimer=setTimeout(()=>{wTimer=null;warm=false},250)}',
	'document.addEventListener("pointerover",e=>{const t=e.target instanceof Element?e.target.closest("[data-custom-tooltip]"):null;if(t&&t!==cur)schedShow(t,false)});',
	'document.addEventListener("pointerout",e=>{const a=cur||pend;if(a&&!(e.relatedTarget instanceof Node&&a.contains(e.relatedTarget))){const n=e.relatedTarget instanceof Element?e.relatedTarget.closest("[data-custom-tooltip]"):null;if(!n)schedHide()}});',
	'document.addEventListener("focusin",e=>{const t=e.target instanceof Element?e.target.closest("[data-custom-tooltip]"):null;if(t)schedShow(t,true)});',
	'document.addEventListener("focusout",()=>{if(cur||pend)schedHide()});',
	'document.addEventListener("keydown",e=>{if(e.key==="Escape"&&(cur||pend))hide()});',
	'document.addEventListener("scroll",hide,true);window.addEventListener("resize",hide);window.addEventListener("blur",hide);document.addEventListener("mouseleave",hide)})();'
].join('');

const LOADING_WAVES_SCRIPT = [
	'(function(){const c=document.querySelector(".panel-loading-canvas");if(!(c instanceof HTMLCanvasElement))return;const ctx=c.getContext("2d");if(!ctx)return;',
	'const bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v=>v/16-0.5);',
	'const isLight=()=>document.body.classList.contains("vscode-light")||document.body.classList.contains("vscode-high-contrast-light");',
	'const darkStops=[[29,138,173],[29,153,138],[16,185,129],[74,222,128]];',
	'const lightStops=[[13,110,150],[13,148,136],[16,185,129]];',
	'let w=0,h=0,img=null,buf=null,raf=0,last=0;',
	'function resize(){const cell=3;w=Math.max(1,Math.ceil(window.innerWidth/cell));h=Math.max(1,Math.ceil(window.innerHeight/cell));c.width=w;c.height=h;img=ctx.createImageData(w,h);buf=img.data}',
	'function draw(t){if(!img||!buf)return;const light=isLight(),stops=light?lightStops:darkStops,lastIdx=stops.length-1,maxSeg=stops.length-2,maxA=light?42:58,invW=1/w,invH=1/h,t1=t*0.0005,t2=t*0.00035,t3=t*0.00065,t1_13=t1*1.3,t2_11=t2*1.1,t3_09=t3*0.9;let p=0;',
	'for(let y=0;y<h;y++){const ny=y*invH,by=(y&3)<<2,sy1=Math.sin(ny*5.2-t1)*1.45+t1_13,cy2=Math.cos(ny*3.6+t2)*1.25-t2_11,ny38=ny*3.8+t3,ny41=t3_09-ny*4.1;',
	'for(let x=0;x<w;x++){const nx=x*invW;',
	'const w1=Math.sin(nx*4.4+sy1);',
	'const w2=Math.cos(nx*3.1+cy2+Math.sin(nx*3.8+ny38)*0.65);',
	'const w3=Math.sin(nx*2.2+ny41);',
	'const raw=(w1*0.44+w2*0.36+w3*0.2)*0.5+0.5;',
	'const fade=raw*raw;',
	'const d=bayer[by+(x&3)];',
	'const v=Math.max(0,Math.min(1,fade+d*0.12));',
	'const q=Math.round(v*5)/5;',
	'const a=Math.max(0,Math.min(1,q*0.45+fade*0.55));',
	'const sv=Math.max(0,Math.min(1,raw*0.95+d*0.05))*lastIdx,si=Math.min(maxSeg,sv|0),sf=sv-si,sa=stops[si],sb=stops[si+1];',
	'buf[p++]=sa[0]+(sb[0]-sa[0])*sf;buf[p++]=sa[1]+(sb[1]-sa[1])*sf;buf[p++]=sa[2]+(sb[2]-sa[2])*sf;buf[p++]=Math.round(a*maxA)}}',
	'ctx.putImageData(img,0,0)}',
	'const reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;',
	'function frame(t){if(t-last>=32){last=t;draw(t)}raf=requestAnimationFrame(frame)}',
	'resize();draw(0);if(!reduced)raf=requestAnimationFrame(frame);',
	'window.addEventListener("resize",()=>{resize();draw(last)});',
	'window.addEventListener("pagehide",()=>{if(raf)cancelAnimationFrame(raf)})})();'
].join('');

export function getPanelScript(updatedAt: number): string {
	return [
		`const vscode=acquireVsCodeApi(),updatedAt=${updatedAt},uiState=vscode.getState()||{};`,
		'const saveUiState=()=>vscode.setState(uiState);',
		'function updateFooter(){const el=document.getElementById("lastUpdated");if(!el)return;const sec=Math.floor(Math.max(0,Date.now()-updatedAt)/1e3);el.textContent=sec<5?"Updated just now":sec<60?"Updated "+sec+"s ago":sec<3600?"Updated "+Math.floor(sec/60)+"m ago":"Updated "+Math.floor(sec/3600)+"h ago"}',
		'function scheduleFooter(){if(!document.getElementById("lastUpdated"))return;const age=Math.max(0,Date.now()-updatedAt);setTimeout(()=>{updateFooter();scheduleFooter()},age<6e4?5e3:15e3)}',
		'if(document.getElementById("lastUpdated")){updateFooter();scheduleFooter()}',
		'function formatRelativeTime(ms){if(ms<=0)return"<1m";const d=Math.floor(ms/864e5),h=Math.floor(ms%864e5/36e5),m=Math.floor(ms%36e5/6e4);return d>0?d+"d"+(h>0?" "+h+"h":""):h>0?h+"h"+(m>0?" "+m+"m":""):m>0?m+"m":"<1m"}',
		'function computeTimelinePosition(time,dayStarts){const n=dayStarts.length-1;if(n<=0||time<=dayStarts[0])return 0;for(let i=0;i<n;i++){const s=dayStarts[i],e=dayStarts[i+1];if(time<e)return((i+(time-s)/(e-s))/n)*100}return 100}',
		'const countdownEls=Array.from(document.querySelectorAll("[data-countdown-target]"),el=>({el,t:Number(el.getAttribute("data-countdown-target")),exp:el.getAttribute("data-countdown-expired")||"Soon"})).filter(x=>Number.isFinite(x.t));',
		'const resetEls=Array.from(document.querySelectorAll("[data-reset-time]"),el=>({el,t:Number(el.getAttribute("data-reset-time"))})).filter(x=>Number.isFinite(x.t));',
		'const timelineEls=Array.from(document.querySelectorAll(".reset-calendar-timeline[data-day-starts]"),tl=>{const ds=(tl.getAttribute("data-day-starts")||"").split(",").map(Number).filter(Number.isFinite);if(ds.length<2)return null;const opts={weekday:"short",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:tl.getAttribute("data-hour12")==="true"},loc=tl.getAttribute("data-locale")||void 0;let fmt;try{fmt=new Intl.DateTimeFormat(loc,opts)}catch{fmt=new Intl.DateTimeFormat(void 0,opts)}return{ds,el:tl.querySelector(".reset-calendar-bar-elapsed"),nm:tl.querySelector(".reset-calendar-now"),fmt}}).filter(Boolean);',
		'function updateLiveCountdowns(){const now=Date.now();for(const x of countdownEls){const d=x.t-now;x.el.textContent=d<=0?x.exp:formatRelativeTime(d)}for(const x of resetEls){const d=x.t-now;x.el.setAttribute("data-tooltip-badge",d<=0?"Soon":"in "+formatRelativeTime(d))}for(const tl of timelineEls){const pct=computeTimelinePosition(now,tl.ds);if(tl.el instanceof HTMLElement)tl.el.style.width=pct+"%";if(tl.nm instanceof HTMLElement){tl.nm.style.left=pct+"%";tl.nm.setAttribute("data-tooltip-content",tl.fmt.format(new Date(now)))}}}',
		'if(countdownEls.length||resetEls.length||timelineEls.length)setInterval(updateLiveCountdowns,3e4);',
		'window.addEventListener("contextmenu",e=>e.preventDefault());',
		CUSTOM_TOOLTIP_SCRIPT,
		'(function(){let curId=null;function setScale(id){if(curId===id)return;if(curId){document.querySelectorAll(\'[data-reset-id="\'+CSS.escape(curId)+\'"]\').forEach(el=>el.classList.remove("scaled"));curId=null}if(id){curId=id;document.querySelectorAll(\'[data-reset-id="\'+CSS.escape(id)+\'"]\').forEach(el=>el.classList.add("scaled"))}}',
		'document.addEventListener("pointerover",e=>{const el=e.target instanceof Element?e.target.closest("[data-reset-id]"):null;setScale(el?el.getAttribute("data-reset-id"):null)});',
		'document.addEventListener("pointerout",e=>{if(!curId)return;const n=e.relatedTarget instanceof Element?e.relatedTarget.closest("[data-reset-id]"):null;if(!n||n.getAttribute("data-reset-id")!==curId)setScale(null)});',
		'document.addEventListener("focusin",e=>{const el=e.target instanceof Element?e.target.closest("[data-reset-id]"):null;if(el)setScale(el.getAttribute("data-reset-id"))});',
		'document.addEventListener("focusout",()=>{if(curId)setScale(null)})})();',
		'const actionCommands={retry:"retry","open-issues":"openIssues","open-review":"openReview","open-github":"openGitHub","dismiss-support":"dismissSupport",openModels:"openAntigravitySettings",prevMonth:"prevMonth",nextMonth:"nextMonth",prevGlobalResetMonth:"prevGlobalResetMonth",nextGlobalResetMonth:"nextGlobalResetMonth"};',
		'document.querySelectorAll("[data-action]").forEach(el=>{const act=el.getAttribute("data-action");el.addEventListener("click",()=>{if(act==="copy-error"){const text=el.closest(".panel-error-screen,.panel-error-banner")?.querySelector(".panel-error-message")?.textContent||"";vscode.postMessage({command:"copyError",text})}else if(actionCommands[act]){if(act==="dismiss-support"){el.closest(".support-banner")?.remove()}vscode.postMessage({command:actionCommands[act]})}})});',
		'const copyTimers=new WeakMap();window.addEventListener("message",e=>{if(e.data?.command!=="copyErrorResult")return;document.querySelectorAll(\'[data-action="copy-error"]\').forEach(el=>{clearTimeout(copyTimers.get(el));const orig=el.getAttribute("data-copy-label")||"Copy error";el.textContent=e.data.success?"Copied":"Copy failed";copyTimers.set(el,window.setTimeout(()=>{copyTimers.delete(el);el.textContent=orig},1800))})});',
		'document.querySelectorAll("[data-open-history]").forEach(btn=>btn.addEventListener("click",()=>{const category=btn.getAttribute("data-open-history");if(category)vscode.postMessage({command:"openHistoryPanel",category})}));',
		'document.querySelectorAll("[data-open-usage]").forEach(btn=>btn.addEventListener("click",()=>vscode.postMessage({command:"openUsagePanel"})));',
		'document.querySelectorAll("[data-open-url]").forEach(el=>{const open=()=>{const url=el.getAttribute("data-open-url");if(url)vscode.postMessage({command:"openExternalUrl",url})};el.addEventListener("click",open);el.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open()}})});',
		'let scrollTimer=null;document.addEventListener("scroll",()=>{if(document.body.classList.contains("panel-loading-body")||scrollTimer)return;scrollTimer=setTimeout(()=>{scrollTimer=null;uiState.scrollY=document.body.scrollTop;saveUiState()},150)},{capture:true,passive:true});',
		'(function(){if(document.body.classList.contains("panel-loading-body"))return;if(typeof uiState.scrollY==="number"&&uiState.scrollY>0)document.body.scrollTop=uiState.scrollY})();',
		LOADING_WAVES_SCRIPT
	].join('');
}

export function getHistoryPanelScript(): string {
	return [
		'const vscode=acquireVsCodeApi(),uiState=vscode.getState()||{};',
		'window.addEventListener("contextmenu",e=>e.preventDefault());',
		'document.querySelectorAll("[data-clear-history]").forEach(btn=>btn.addEventListener("click",()=>{const category=btn.getAttribute("data-clear-history");if(category)vscode.postMessage({command:"clearHistory",category})}));',
		'let scrollTimer=null;window.addEventListener("scroll",()=>{if(scrollTimer)return;scrollTimer=setTimeout(()=>{scrollTimer=null;uiState.scrollY=window.scrollY;vscode.setState(uiState)},150)},{passive:true});',
		'if(typeof uiState.scrollY==="number"&&uiState.scrollY>0)window.scrollTo(0,uiState.scrollY);'
	].join('');
}

export function getUsagePanelScript(): string {
	return [
		'const vscode=acquireVsCodeApi(),uiState=vscode.getState()||{};',
		'window.addEventListener("contextmenu",e=>e.preventDefault());',
		CUSTOM_TOOLTIP_SCRIPT,
		'document.querySelector(".usage-range")?.addEventListener("change",ev=>{uiState.scrollY=window.scrollY;vscode.setState(uiState);vscode.postMessage({command:"setUsageRange",range:ev.target.value})});',
		'document.querySelector("[data-open-usage-card]")?.addEventListener("click",()=>vscode.postMessage({command:"openUsageCard"}));',
		'let scrollTimer=null;window.addEventListener("scroll",()=>{if(scrollTimer)return;scrollTimer=setTimeout(()=>{scrollTimer=null;uiState.scrollY=window.scrollY;vscode.setState(uiState)},150)},{passive:true});',
		'if(typeof uiState.scrollY==="number"&&uiState.scrollY>0)window.scrollTo(0,uiState.scrollY);'
	].join('');
}

export function getUsageCardScript(): string {
	return [
		'const vscode=acquireVsCodeApi();',
		'window.addEventListener("contextmenu",e=>e.preventDefault());',
		'document.querySelector("[data-card-range]")?.addEventListener("change",ev=>vscode.postMessage({command:"setCardRange",range:ev.target.value}));',
		'document.querySelector("[data-card-theme]")?.addEventListener("change",ev=>vscode.postMessage({command:"setCardTheme",theme:ev.target.value}));',
		'function getSvg(){const el=document.querySelector(".usage-card-preview svg");return el?new XMLSerializer().serializeToString(el):""}',
		'function exportPng(btn){const svg=getSvg();if(!svg)return;const orig=btn.textContent;btn.disabled=true;btn.textContent="Rendering…";const blob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"});const url=URL.createObjectURL(blob);const img=new Image();img.onload=()=>{try{const c=document.createElement("canvas");c.width=1600;c.height=920;const ctx=c.getContext("2d");if(ctx){ctx.drawImage(img,0,0,1600,920);vscode.postMessage({command:"saveUsageCardPng",dataUrl:c.toDataURL("image/png")})}else{vscode.postMessage({command:"usageCardError",message:"Failed to render PNG preview."})}}catch{vscode.postMessage({command:"usageCardError",message:"Failed to render PNG preview."})}finally{URL.revokeObjectURL(url);btn.disabled=false;btn.textContent=orig}};img.onerror=()=>{URL.revokeObjectURL(url);btn.disabled=false;btn.textContent=orig;vscode.postMessage({command:"usageCardError",message:"Failed to render PNG preview."})};img.src=url}',
		'document.querySelectorAll("[data-card-export]").forEach(btn=>btn.addEventListener("click",()=>{const mode=btn.getAttribute("data-card-export");if(mode==="png"){exportPng(btn)}else if(mode==="svg"){const svg=getSvg();if(svg)vscode.postMessage({command:"saveUsageCardSvg",svg})}else if(mode==="copy"){const svg=getSvg();if(svg)vscode.postMessage({command:"copyUsageCardSvg",svg})}}));',
		'let copyTimer=null;window.addEventListener("message",e=>{if(e.data?.command!=="copyUsageCardResult")return;const btn=document.querySelector(\'[data-card-export="copy"]\');if(!btn)return;clearTimeout(copyTimer);const orig=btn.getAttribute("data-copy-label")||"Copy SVG";btn.textContent=e.data.success?"Copied":"Copy failed";copyTimer=window.setTimeout(()=>{btn.textContent=orig},1800)});'
	].join('');
}
