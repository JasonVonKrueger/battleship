'use strict';

/** <pass-screen> hides both boards while the device changes hands. Emits "continue". */
class PassScreen extends HTMLElement {
  player = '';
  message = '';

  connectedCallback() {
    this.innerHTML = `
      <h1 tabindex="-1"></h1>
      <p class="lede"></p>
      <button type="button" class="primary"></button>`;
    this.querySelector('h1').textContent = `Pass to ${this.player}`;
    this.querySelector('p').textContent = this.message;
    const button = this.querySelector('button');
    button.textContent = `I’m ${this.player}`;
    button.addEventListener('click', () => this.dispatchEvent(new CustomEvent('continue')));
  }
}

customElements.define('pass-screen', PassScreen);
