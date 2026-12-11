const screen = document.querySelector('#screen');
const anchor = document.querySelector('#menu-anchor');
screen.dataset.case = SCENARIO;
const menu = '<vire-menu id="track-menu" size="touch" glass>'
  + '<vire-button size="touch" glass="present">'
  + '<button id="track-menu-trigger" type="button" popovertarget="track-menu-list">Track options</button>'
  + '</vire-button>'
  + '<div id="track-menu-list" popover>'
  + '<button type="button" popovertarget="track-menu-list" popovertargetaction="hide">Next track</button>'
  + '<button type="button" popovertarget="track-menu-list" popovertargetaction="hide" disabled>Add to queue</button>'
  + '</div></vire-menu>';
const button = '<vire-button glass="present"><button type="button">Play</button></vire-button>';
// Same vector path and viewport as the native lab drawable, above the lens.
const glyph = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">'
  + '<path d="M5,5 L16,12 L5,19 Z M17,5 H19 V19 H17 Z"/></svg>';
const icon = '<vire-icon-button glass="present"><button type="button" aria-label="Next track">'
  + glyph + '</button></vire-icon-button>';
anchor.innerHTML = { text: button, icon, menu }[SCENARIO];

let activations = 0;
const action = SCENARIO === 'menu' ? '#track-menu-list button' : '#menu-anchor button';
document.querySelector(action).addEventListener('click', () => {
  document.querySelector('#state').textContent = 'Activations: ' + ++activations;
  if (SCENARIO === 'text') return;
  document.querySelector('#title').textContent = 'Night Bus';
  document.querySelector('#subtitle').textContent = 'Signal Coast · Evening mix';
  document.querySelector('#duration').textContent = '4:56';
  document.querySelector('#cover').style.background = '#765fa7';
});
defineVireElements();
