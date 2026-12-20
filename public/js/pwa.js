'use strict';

// Service workers need https (or localhost), so this is skipped when opened from disk.
if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js');
}

/** Adding the game to the home screen. Fires "installchange" on window when `available` may have changed. */
const Installer = {
  prompt: null, // Chrome's saved install prompt

  get isInstalled() {
    return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  },

  /** iOS has no install prompt, only Share > Add to Home Screen. iPads call themselves Macs. */
  get isIOS() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  },

  get available() {
    return !this.isInstalled && (Boolean(this.prompt) || this.isIOS);
  },

  setPrompt(prompt) {
    this.prompt = prompt;
    window.dispatchEvent(new Event('installchange'));
  },

  async install() {
    const { prompt } = this;
    if (!prompt) {
      this.showSteps();
      return;
    }
    prompt.prompt();
    await prompt.userChoice;
    this.setPrompt(null); // each prompt works once; Chrome sends another if they decline
  },

  showSteps() {
    const dialog = document.createElement('dialog');
    dialog.className = 'panel';
    dialog.setAttribute('aria-labelledby', 'install-title');
    dialog.innerHTML = `
      <h2 id="install-title">Add to your home screen</h2>
      <ol class="steps">
        <li>Tap the Share button
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 15V3M8 6.5 12 3l4 3.5M8 10H6v11h12V10h-2"/></svg></li>
        <li>Choose <b>Add to Home Screen</b></li>
        <li>Tap <b>Add</b></li>
      </ol>
      <p class="hint">Finish any game you’re playing here first. The installed game keeps its own saves.</p>
      <button type="button" class="close">Got it</button>`;
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || e.target.matches('.close')) dialog.close();
    });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  },
};

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // offer it from the menu instead of a browser banner
  Installer.setPrompt(e);
});
window.addEventListener('appinstalled', () => Installer.setPrompt(null));
