// Teaser: muted autoplay loop; "Tap for sound" restarts the current video with audio and shows the controls.
(function () {
  const video = document.getElementById('teaser-video');
  const unmute = document.getElementById('teaser-unmute');
  if (!video) return;
  const tabs = Array.from(document.querySelectorAll('.teaser-tab'));
  let withSound = false;

  function startWithSound() {
    withSound = true;
    video.muted = false;
    video.controls = true;
    video.currentTime = 0;
    video.play().catch(function () {});
    if (unmute) unmute.classList.add('is-hidden');
  }
  if (unmute) unmute.addEventListener('click', startWithSound);

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      if (tab.classList.contains('is-active')) return;
      tabs.forEach(function (t) {
        const on = t === tab;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      video.poster = tab.dataset.poster || '';
      video.src = tab.dataset.src;
      video.muted = !withSound;
      video.load();
      video.play().catch(function () {});
    });
  });
})();
