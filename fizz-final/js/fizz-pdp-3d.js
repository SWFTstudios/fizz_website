/**
 * Bottle page: ties the 3D viewer (js/fizz-bottle-3d.js, embedded mode) to the PDP gallery.
 *
 * The viewer's stage sits over the gallery stage. It shows while one of the three bottle slides
 * is active (the gallery marks the stage .is-studio and data-tone 0/1/2) and takes that slide's
 * colorway; on lifestyle slides it hides so the photos show. The 3D action buttons in the buy box
 * bring the bottle back first if a photo is showing. The "Inside the bottle" 3D figure follows
 * the same colorway. Pointer drags on the 3D stage orbit the
 * bottle instead of swiping the gallery.
 */
(function () {
  'use strict';
  var root = document.querySelector('.pdp-hero[data-fizz-3d]');
  var anatomy = document.querySelector('[data-fizz-3d-anatomy]');
  var stage = document.querySelector('[data-gallery-stage]');
  var view = root && root.querySelector('[data-fizz-3d-stage]');
  if (!root || !stage || !view) return;
  var TONES = ['stone', 'onyx', 'pacific'];

  function sync() {
    var studio = stage.classList.contains('is-studio');
    var tone = parseInt(stage.getAttribute('data-tone'), 10);
    view.classList.toggle('is-off', !studio);
    if (studio && TONES[tone]) root.setAttribute('data-colorway', TONES[tone]);
    // "Inside the bottle" figure shows the colorway picked above
    if (anatomy && root.getAttribute('data-colorway')) anatomy.setAttribute('data-colorway', root.getAttribute('data-colorway'));
  }
  new MutationObserver(sync).observe(stage, { attributes: true, attributeFilter: ['class', 'data-tone'] });
  sync();
  // No modules / WebGL or a stuck load: give the gallery back to the photos
  setTimeout(function () {
    if (!root.classList.contains('is-ready')) root.classList.add('is-fallback');
  }, 20000);

  ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove'].forEach(function (t) {
    view.addEventListener(t, function (e) { e.stopPropagation(); }, { passive: true });
  });

  // Actions: show the bottle slide for the current colorway first
  root.querySelectorAll('[data-fizz-3d-action]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!view.classList.contains('is-off')) return;
      var i = TONES.indexOf(root.getAttribute('data-colorway'));
      var thumb = document.querySelector('[data-slide-index="' + (i < 0 ? 0 : i) + '"]');
      if (thumb) thumb.click();
    }, true);
  });
})();
