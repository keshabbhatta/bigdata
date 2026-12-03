// Runs before the page is drawn so it never flashes white in dark mode.
// Saved choice ('light' / 'dark') wins; otherwise follow the phone's setting.
(function () {
  try {
    var choice = localStorage.getItem('rh.theme');
    var dark = choice ? choice === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) { /* storage blocked: stay light */ }
})();
