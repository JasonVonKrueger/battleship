'use strict';

/** <room-lobby> is shown while waiting for the other player. Emits "quit". */
class RoomLobby extends HTMLElement {
  heading = '';
  message = '';
  code = null; // set to show the code and the invite button

  connectedCallback() {
    this.innerHTML = `
      <button type="button" class="close-button" aria-label="Back to menu">${CLOSE_ICON}</button>
      <div class="lobby-text">
        <h1 tabindex="-1"></h1>
        <p class="room-code"></p>
        <p class="lede" role="status"></p>
      </div>
      <button type="button" class="primary invite">Send invite</button>`;
    this.querySelector('h1').textContent = this.heading;
    this.querySelector('.lede').textContent = this.message;
    this.querySelector('.close-button').addEventListener('click', () => this.dispatchEvent(new CustomEvent('quit')));

    const code = this.querySelector('.room-code');
    code.hidden = !this.code;
    code.textContent = this.code ?? '';
    if (this.code) code.setAttribute('aria-label', `Room code ${[...this.code].join(' ')}`);

    // Sharing and the clipboard need https. Without them the code on screen is enough.
    const invite = this.querySelector('.invite');
    invite.hidden = !this.code || !(navigator.share || navigator.clipboard);
    if (!navigator.share) invite.textContent = 'Copy invite link';
    invite.addEventListener('click', () => this.#invite());
  }

  async #invite() {
    const url = `${location.origin}${location.pathname}?room=${this.code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Battleship', text: `Play Battleship with me. Room code: ${this.code}`, url });
      } else {
        await navigator.clipboard.writeText(url);
        showToast('Link copied');
      }
    } catch (error) {
      if (error.name !== 'AbortError') showToast('Couldn’t share the link. Give them the code instead.');
    }
  }
}

customElements.define('room-lobby', RoomLobby);
