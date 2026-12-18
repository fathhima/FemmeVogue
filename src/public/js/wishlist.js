(function () {
  let state = { loggedIn: false, productIds: [] };
  let latestRequest = 0;

  function renderWishlistHearts() {
    const saved = new Set(state.productIds);
    document.querySelectorAll('[data-wishlist-toggle]').forEach(button => {
      const added = saved.has(button.dataset.productId);
      const icon = button.querySelector('.fa-heart');
      if (icon) {
        icon.classList.toggle('fa-solid', added);
        icon.classList.toggle('fa-regular', !added);
      }
      button.setAttribute('aria-pressed', String(added));
      button.setAttribute('aria-label', added ? 'Remove from wishlist' : 'Add to wishlist');
    });
  }

  async function refreshWishlist() {
    const requestId = ++latestRequest;
    try {
      const response = await fetch('/wishlist/state', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Could not load wishlist');
      const data = await response.json();
      if (requestId !== latestRequest) return;
      state = data;
      document.querySelectorAll('.wishlist-count-link').forEach(link => {
        const badge = link.querySelector('.wishlist-count-badge');
        badge.hidden = data.count <= 0;
        badge.textContent = data.count > 99 ? '99+' : String(data.count);
        link.setAttribute('aria-label', `Wishlist, ${data.count} ${data.count === 1 ? 'item' : 'items'}`);
      });
      renderWishlistHearts();
    } catch (error) {
      console.error('Could not refresh wishlist:', error);
    }
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-wishlist-toggle]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch(`/shop/wishlist/toggle/${encodeURIComponent(button.dataset.productId)}`, {
        method: 'POST', headers: { Accept: 'application/json' }
      });
      if (response.status === 401) { window.location.href = '/login'; return; }
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not update wishlist.');
      await refreshWishlist();
    } catch (error) {
      if (window.Swal) window.Swal.fire({ icon: 'error', title: 'Wishlist', text: error.message });
      else window.alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  window.refreshWishlist = refreshWishlist;
  window.renderWishlistHearts = renderWishlistHearts;
  refreshWishlist();
  window.addEventListener('pageshow', refreshWishlist);
})();
