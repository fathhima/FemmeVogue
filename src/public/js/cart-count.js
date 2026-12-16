(function () {
  let latestRequest = 0;
  async function refreshCartCount() {
    const requestId = ++latestRequest;
    try {
      const response = await fetch('/cart/count', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const { count } = await response.json();
      if (requestId !== latestRequest) return;
      document.querySelectorAll('.cart-count-link').forEach(link => {
        const badge = link.querySelector('.cart-count-badge');
        badge.hidden = count <= 0;
        badge.textContent = count > 99 ? '99+' : String(count);
        link.setAttribute('aria-label', `Shopping cart, ${count} ${count === 1 ? 'item' : 'items'}`);
      });
    } catch (error) {
      console.error('Could not refresh cart count:', error);
    }
  }
  window.refreshCartCount = refreshCartCount;
  refreshCartCount();
  window.addEventListener('pageshow', refreshCartCount);
})();
