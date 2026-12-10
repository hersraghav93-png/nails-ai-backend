/* Load the fixture-only promotion/checkout bridge on shopping intent. */
(function(){'use strict';let pending=false;function load(){if(pending||window.NBDCommerce4)return;pending=true;const script=document.createElement('script');script.src='/nbd-commerce/checkout-bridge.js';script.async=true;script.onerror=()=>{pending=false;};document.head.append(script);}
  document.addEventListener('click',event=>{if(event.target.closest?.('#nav-cart-btn,#mobile-nav-cart-btn,#product-modal-add-bag,#product-modal-checkout-btn,#cart-checkout-cta'))load();},true);
  window.addEventListener('nbd_cart_updated',load);
})();
