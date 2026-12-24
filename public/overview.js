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
  var was = 0; // Where the reader was before the grid opened.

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
    window.scrollTo(0, was);
  }

  button.addEventListener('click', function () {
    if (open()) { leave(); return; }
    // Going in starts at the top, so the first sheet is under the cursor rather
    // than halfway up the screen.
    was = window.scrollY;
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
