window.addEventListener('DOMContentLoaded', () => {
    const searchContainer = document.getElementById('search');
    const searchModal = document.getElementById('searchModal');
    const searchVersion = document.body.dataset.searchVersion || '';

    let pagefind = null;
    let filterApplied = false;

    const applyVersionFilter = () => {
        if (!pagefind || !searchVersion || filterApplied || typeof pagefind.triggerFilters !== 'function') {
            return;
        }
        pagefind.triggerFilters({ version: [searchVersion] });
        filterApplied = true;
    };

    if (searchContainer) {
        if (typeof PagefindUI === 'function') {
            pagefind = new PagefindUI({
                element: '#search',
                showSubResults: true,
                showImages: false
            });

            if (searchVersion) {
                requestAnimationFrame(() => applyVersionFilter());
            }
        } else {
            const notice = document.createElement('div');
            notice.className = 'alert alert-secondary mb-0';
            notice.setAttribute('role', 'status');
            notice.textContent = 'Search index is unavailable. Run "npm run build" to generate the Pagefind index.';
            searchContainer.appendChild(notice);
        }
    }

    if (searchModal) {
        searchModal.addEventListener('shown.bs.modal', () => {
            applyVersionFilter();
            const searchInput = searchModal.querySelector('.pagefind-ui__search-input');
            if (searchInput) {
                searchInput.focus();
            }
        });

        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                    bootstrap.Modal.getOrCreateInstance(searchModal).toggle();
                }
            }
        });
    }
});
