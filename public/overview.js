/*
 * The page overview: every sheet at once, in a grid, to get to page 74 without
 * scrolling past 73 others.
 *
 * All of the work is in style.css — the sheets are already on the page, so the
 * overview is one class on <main> rather than a second copy of the document.
 * What is left here is the part CSS can't do: putting the reader back where
 * they asked to be.
 */
(function () {
  'use strict';

  var button = document.getElementById('overview');
  var main = document.querySelector('main');
  if (!button || !main) return;
  var was = null; // The sheet the reader was on before the grid opened, and its height on the screen.

  function open() {
    return main.classList.contains('is-grid');
  }

  function toggle(on) {
    main.classList.toggle('is-grid', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  /** Coming back out without picking a sheet lands wherever the reader was. */
  function leave() {
    toggle(false);
    if (!was) { window.scrollTo(0, 0); return; }
    // By the sheet, not the scroll position: sheets off the screen are only
    // measured once drawn, so the ones above may have changed height.
    was.sheet.scrollIntoView();
    window.scrollBy(0, was.sheet.getBoundingClientRect().top - was.top);
  }

  button.addEventListener('click', function () {
    if (open()) { leave(); return; }
    // Going in starts at the top, so the first sheet is under the cursor rather
    // than halfway up the screen.
    was = null;
    main.querySelectorAll('.sheet').forEach(function (sheet) {
      var r = sheet.getBoundingClientRect();
      if (!was && r.bottom > window.innerHeight / 3) was = { sheet: sheet, top: r.top };
    });
    toggle(true);
    window.scrollTo(0, 0);
  });

  // Picking a sheet closes the grid and leaves that page under the reader. The
  // click lands on whatever was drawn inside the sheet, so walk back up to it.
  main.addEventListener('click', function (e) {
    if (!open()) return;
    var sheet = e.target.closest('.sheet');
    if (!sheet) return;
    toggle(false);
    sheet.scrollIntoView();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && open()) leave();
  });
}());
