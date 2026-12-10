/* Tiny intent loader: no session, model or widget bundle is loaded on page view. */
(function(){'use strict';if(document.getElementById('nbd-divv-launcher'))return;
  const button=document.createElement('button');button.type='button';button.id='nbd-divv-launcher';button.setAttribute('aria-label','Ask Divv, your nail companion');button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','nbd-divv-panel');
  button.textContent='d.  Ask Divv';button.style.cssText='position:fixed;right:20px;bottom:max(20px,env(safe-area-inset-bottom));z-index:9900;min-height:48px;padding:12px 21px;border:1px solid #70434d;border-radius:999px;background:#4b2732;color:#fffaf8;font:600 14px/1.4 Manrope,system-ui,sans-serif;box-shadow:0 8px 30px #3d2a2f26;cursor:pointer;';document.body.append(button);
  let pending=null;
  const open=event=>{event?.preventDefault();if(window.NbdDivv){window.NbdDivv.open();return;}if(pending)return;
    performance.mark('nbd-divv-intent');button.textContent='Opening Divv…';pending=new Promise((resolve,reject)=>{
      const css=document.createElement('link');css.rel='stylesheet';css.href='/nbd-commerce/widget.css';document.head.append(css);
      const script=document.createElement('script');script.src='/nbd-commerce/widget.js';script.async=true;script.onload=()=>resolve();script.onerror=reject;document.head.append(script);
    }).then(()=>{window.NbdDivv.open();performance.mark('nbd-divv-ready');performance.measure('nbd-divv-open','nbd-divv-intent','nbd-divv-ready');}).catch(()=>{button.textContent='Try Divv again';pending=null;});};
  button.addEventListener('click',open);
  document.addEventListener('click',event=>{if(event.target.closest?.('#mobile-divv-trigger,#nav-divv-btn,#mobile-drawer-divv-btn,#shop-divv-help,#product-return-divv,a[href="#divv"]'))open(event);});
})();
