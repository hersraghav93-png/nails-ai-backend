/* Isolated response-only boundary. No production frontend file is modified. */
(function(){'use strict';if(window.NBD_PHASE4_BOUNDARY)return;window.NBD_PHASE4_BOUNDARY=true;window.NBD_RELEASE_PREVIEW=false;
  const original=window.fetch.bind(window),origin=location.origin;
  window.fetch=function(input,options){let u;try{u=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,document.baseURI);}catch{return Promise.reject(Error('ISOLATED_REQUEST_REJECTED'));}
    if(u.origin!==origin)return Promise.reject(Error('REMOTE_NETWORK_DISABLED_IN_LOCAL_STOREFRONT'));return original(input,options);};
  if(navigator.sendBeacon){const send=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=(url,data)=>{try{return new URL(url,document.baseURI).origin===origin?send(url,data):false;}catch{return false;}};}
  const open=window.open.bind(window);window.open=function(url,target,features){let next;try{next=new URL(url||location.href,document.baseURI);}catch{return null;}return next.origin===origin?open(next.href,target,features):null;};
  document.addEventListener('click',event=>{const a=event.target.closest?.('a[href]');if(!a)return;let url;try{url=new URL(a.href,document.baseURI);}catch{return;}
    if(!['http:','https:'].includes(url.protocol))return;if(url.origin!==origin){event.preventDefault();event.stopImmediatePropagation();a.title='External destinations are disabled in this isolated local test.';}},true);
  window.NAILS_CONFIG={...(window.NAILS_CONFIG||{}),apiUrl:origin+'/fixture',firebase:null};
})();
