(function(){'use strict';if(window.NbdDivv)return;
  const panel=document.createElement('section');panel.id='nbd-divv-panel';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','nbd-divv-title');
  panel.innerHTML='<header class="nbd-head"><span class="nbd-mark" aria-hidden="true">d.</span><div class="nbd-heading"><h2 id="nbd-divv-title">Divv</h2><p>Nails by Divya · Your nail companion</p></div><button type="button" class="nbd-icon" id="nbd-divv-close" aria-label="Close Divv"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header><div id="nbd-divv-log" class="nbd-log" role="log" aria-live="polite" aria-label="Your conversation with Divv"><div class="nbd-welcome" id="nbd-divv-welcome"><p class="nbd-welcome-eyebrow">A little guidance, just for you</p><h3>Let’s find your kind of beautiful.</h3><p>From your first press-on set to a design you have in mind, I can help you take the next step.</p><div class="nbd-suggestions"><button class="nbd-chip" data-question="How do I measure for press-on nails?" type="button">Find my size</button><button class="nbd-chip" data-question="Can I reuse press-on nails?" type="button">Care & reuse</button><button class="nbd-chip" data-question="I would like a custom nail design." type="button">A custom design</button></div></div></div><div id="nbd-divv-status" class="nbd-status" role="status"></div><div id="nbd-divv-consent" class="nbd-consent"><label><input id="nbd-divv-agree" type="checkbox"><span>I agree to automated support for this conversation. This does not sign me up for marketing.</span></label><button type="button" class="nbd-primary" id="nbd-divv-start">Start a conversation</button></div><form class="nbd-composer" id="nbd-divv-form"><div class="nbd-form-row"><label for="nbd-divv-input" class="sr-only">Message Divv</label><textarea id="nbd-divv-input" aria-label="Message Divv" maxlength="4000" placeholder="What’s on your mind?" rows="1" disabled></textarea><button type="submit" class="nbd-send" id="nbd-divv-send" aria-label="Send message to Divv" disabled><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg></button></div><div class="nbd-tools"><button type="button" class="nbd-text-button" id="nbd-divv-human" disabled>Speak with the team</button><button type="button" class="nbd-text-button nbd-hidden" id="nbd-divv-retry">Try that message again</button><button type="button" class="nbd-text-button" id="nbd-divv-end" disabled>End chat</button></div><p class="nbd-footer-note">Automated guidance · appointments confirmed by the team</p></form>';
  const scrim=document.createElement('div');scrim.id='nbd-divv-scrim';scrim.hidden=true;document.body.append(scrim,panel);
  const $=id=>document.getElementById('nbd-divv-'+id),launcher=document.getElementById('nbd-divv-launcher');let csrf='',active=false,busy=false,paused=false,opener=null,pending=null,queued='',generation=0;
  const status=(text,error=false)=>{$('status').textContent=text;$('status').classList.toggle('error',error);};
  function controls(){const locked=busy||paused; $('input').disabled=locked||!!pending;$('send').disabled=locked||!!pending;$('human').disabled=locked;$('end').disabled=!connection&&(!active||busy);$('end').textContent=connection?'Cancel connection':'End chat';$('start').disabled=busy;$('agree').disabled=busy;$('consent').classList.toggle('nbd-hidden',active);}
  async function api(path,body,{token=true,csrfValue=csrf,signal}={}){const headers={'Content-Type':'application/json'};if(csrfValue)headers['X-CSRF-Token']=csrfValue;if(token&&typeof window.NailsAuth?.getToken==='function'){const t=await window.NailsAuth.getToken();if(typeof t==='string'&&t&&t.length<10000)headers.Authorization='Bearer '+t;}
    const response=await fetch('/commerce/'+path,{method:'POST',credentials:'same-origin',cache:'no-store',headers,body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});let data;try{data=await response.json();}catch{throw Error('COMMERCE_REPLY_UNAVAILABLE');}if(!response.ok)throw Object.assign(Error('COMMERCE_REQUEST_REJECTED'),{code:data.error||data.code,status:response.status});return data;}
  function bubble(text,who,disclosure){const node=document.createElement('div');node.className='nbd-turn'+(who==='user'?' user':'');const label=document.createElement('small');label.textContent=who==='user'?'YOU':disclosure||'DIVV · AUTOMATED ASSISTANT';const content=document.createElement('div');content.className='nbd-turn-text';content.textContent=text;node.append(label,content);$('log').append(node);$('log').scrollTop=$('log').scrollHeight;return node;}
  function safeProduct(p){if(!p||typeof p.sku!=='string'||!/^[A-Z]{2,10}-\d{2,8}$/.test(p.sku)||typeof p.name!=='string'||p.name.length>180||p.currency!=='INR'||typeof p.unitPrice!=='number'||!Number.isFinite(p.unitPrice)||p.unitPrice<0||Math.abs(p.unitPrice*100-Math.round(p.unitPrice*100))>1e-6)return null;
    let url,image;try{url=new URL(p.url,location.origin);image=new URL(p.imageUrl,location.origin);}catch{return null;}if(![location.origin,'https://nailsbydivya.store'].includes(url.origin)||!/^\/products\/[a-z0-9-]+\/$/.test(url.pathname)||url.search||url.hash||![location.origin,'https://nailsbydivya.store'].includes(image.origin)||!/^\/assets\/[\w\-./ %]+\.(?:webp|png|jpe?g|avif)$/i.test(image.pathname)||/%(?:2e|2f|5c)|\.\./i.test(image.pathname))return null;
    return {...p,url:url.pathname,imageUrl:image.pathname};}
  function products(list){if(!Array.isArray(list))return;for(const raw of list.slice(0,4)){const p=safeProduct(raw);if(!p)continue;const link=document.createElement('a');link.className='nbd-card';link.dataset.nbdProduct=p.sku;link.href=p.url;link.setAttribute('aria-label','View '+p.name+' and sizes');const image=document.createElement('img');image.src=p.imageUrl;image.alt=p.name+' handmade press-on nail set';image.width=88;image.height=112;image.loading='lazy';image.decoding='async';const copy=document.createElement('div');copy.className='nbd-card-copy';const title=document.createElement('h4');title.textContent=p.name;const price=document.createElement('p');price.textContent=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(p.unitPrice)+' per set';const action=document.createElement('span');action.textContent=p.available===false?'View this design →':'View set & sizes →';copy.append(title,price,action);link.append(image,copy);$('log').append(link);}$('log').scrollTop=$('log').scrollHeight;}
  let connection;
  async function ready(signal){
    // Retry only the read-only readiness check. A timed-out POST might have committed.
    for(let i=0;i<4;i++){
      signal.throwIfAborted();
      try{
        const r=await fetch('/commerce/ready',{cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(13500)])});
        if(r.ok&&(await r.json()).ready===true)return;
        if(![502,503,504].includes(r.status))break;
      }catch{signal.throwIfAborted();}
      if(i<3)await new Promise((resolve,reject)=>{
        const timer=setTimeout(resolve,1500*(i+1));
        signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});
      });
    }
    throw Error('Not ready');
  }
  function cancel(){
    if(!connection)return;
    generation++;connection.abort();connection=null;busy=false;controls();
    status('Connection cancelled. Your question is still here.');
  }
  async function start(human=false){
    if(busy||active)return;
    if(!$('agree').checked){status('Please choose automated support consent to begin.',true);$('agree').focus();return;}
    const current=generation;
    connection=new AbortController();
    const signal=AbortSignal.any([connection.signal,AbortSignal.timeout(64000)]);
    busy=true;controls();status('Connecting to Divv… Your question will stay here. You can read the care guide while you wait.');
    let connected=false;
    try{
      await ready(signal);signal.throwIfAborted();
      if(current!==generation||!$('agree').checked)return;
      const data=await api('session',{consent:true},{csrfValue:'',signal});
      if(current!==generation)return;
      if(!data.csrfToken||typeof data.csrfToken!=='string'||data.csrfToken.length>2048)throw Error('INVALID_SESSION');
      csrf=data.csrfToken;active=true;paused=Boolean(data.paused);connected=true;
      status(paused?'Your conversation is paused for the team.':'How can I help?');
    }catch{
      if(current===generation){
        status('We couldn’t connect. Your question is saved here. Try again or use the contact options on this page to reach Divya.',true);
        $('start').textContent='Try connecting again';
      }
    }finally{
      if(current===generation){busy=false;connection=null;controls();}
    }
    if(connected&&!paused&&current===generation){
      if(human)return handover();
      $('input').focus();if($('input').value.trim())await send($('input').value.trim());
    }
  }
  async function send(text,retry=false){if(!active||busy||paused||!text.trim())return;const current=generation;if(!retry&&pending)return;if(!retry){pending={text,requestId:crypto.randomUUID()};bubble(text,'user');$('input').value='';}if(!pending)return;busy=true;controls();$('retry').classList.add('nbd-hidden');status('Divv is preparing your reply…');const started=performance.now();try{const data=await api('message',pending);if(current!==generation)return;if(data.error)throw Error('REPLY_UNAVAILABLE');if(data.draft&&typeof data.draft.body==='string'){bubble(data.draft.body,'assistant',data.draft.disclosure);products(data.draft.products||data.products);}paused=Boolean(data.paused||data.state==='human'||data.state==='blocked');if(!data.draft&&!paused)throw Error('REPLY_MISSING');status(paused?'Your conversation is paused for the team.':'Here to help with your next step.');performance.measure('nbd-divv-reply',{start:started,end:performance.now()});pending=null;}catch(error){if(current!==generation)return;if([401,403,409,428].includes(error.status)){active=false;csrf='';paused=false;$('input').value=pending.text;pending=null;status('Your support session changed. Please start a fresh conversation.',true);}else{status('We couldn’t prepare that reply. You can try again or speak with the team.',true);$('retry').classList.remove('nbd-hidden');}}finally{busy=false;controls();if(active&&!paused)$('input').focus();}}
  async function handover(){if(!active||busy)return;busy=true;controls();try{await api('handover',{});paused=true;pending=null;$('retry').classList.add('nbd-hidden');status('Your conversation is paused for the team. We’ll review your enquiry.');}catch{status('We couldn’t save the team request. Please try again.',true);}finally{busy=false;controls();}}
  async function end({identityChanged=false}={}){const old=csrf;generation++;csrf='';active=false;paused=false;pending=null;queued='';busy=false;$('agree').checked=false;$('input').value='';$('retry').classList.add('nbd-hidden');for(const child of [...$('log').children])if(child.id!=='nbd-divv-welcome')child.remove();controls();status(identityChanged?'Your sign-in changed. Start a fresh conversation to continue.':'Your conversation has ended. Start again whenever you like.');if(old)try{await api('logout',{}, {token:false,csrfValue:old});}catch{}}
  function close(){cancel();panel.hidden=true;scrim.hidden=true;launcher.setAttribute('aria-expanded','false');launcher.textContent='d.  Ask Divv';(opener?.isConnected?opener:launcher).focus();}
  function open(){opener=document.activeElement;panel.hidden=false;scrim.hidden=false;launcher.setAttribute('aria-expanded','true');launcher.textContent='d.  Ask Divv';(active&&!paused?$('input'):$('close')).focus();}
  $('close').onclick=close;scrim.onclick=close;$('start').onclick=()=>start();$('form').onsubmit=e=>{e.preventDefault();active?send($('input').value.trim()):start();};$('input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();active?send($('input').value.trim()):start();}});$('retry').onclick=()=>pending&&send(pending.text,true);$('human').onclick=()=>active?handover():start(true);$('end').onclick=()=>connection?cancel():end();
  panel.addEventListener('click',e=>{const chip=e.target.closest('[data-question]');if(!chip)return;const q=chip.dataset.question;if(busy||pending)return;if(active&&!paused){$('input').value=q;$('input').focus();}else{if(busy)return;$('input').value=q;status('Choose support consent, then start to ask this question.');$('agree').focus();}});
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();return;}if(e.key!=='Tab')return;const els=[...panel.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),a[href]')].filter(n=>n.getClientRects().length);const first=els[0],last=els[els.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
  // A paused conversation disables its focused send/handover control. Escape
  // must still close the dialog when the browser moves focus to the document.
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopImmediatePropagation();close();}},true);
  let buyer=window.NailsAuth?.getUser?.()?.id||null;document.addEventListener('nails:auth-changed',event=>{const next=event.detail?.user?.id||null;if(buyer===next&&!buyer&&!active&&event.detail)return;buyer=next;if(connection)cancel();if(active||csrf||$('input').value)end({identityChanged:true});});controls();window.NbdDivv=Object.freeze({open,close});
})();
