// Optional site menu adapter. This is page UI, not an extension permission prompt.
(() => {
  const picker = document.currentScript.dataset.picker;
  const client = window.AWorldsClient;
  const handoff = window.AWorldsHandoff;
  if (!client || !handoff || !picker) return;
  const host = new URL(picker).hostname;
  function install(scene) {
    const menu = scene.components['aw-menu'];
    if (!menu) return;
    let message = '';
    let revision = 0;
    async function choose(file) {
      const current = ++revision;
      message = file ? 'Choose a selection file you trust.' : 'Check the recipient in the picker window.';
      menu.refresh();
      try {
        const result = file ? await handoff.importSelectionFromInput({apply:false})
          : await handoff.openPicker(picker, {scene, apply:false});
        if (current !== revision) return;
        if (!result.ok) {
          message = 'No change: ' + result.status + '. Try outside VR or import a file.';
        } else if (file && !window.confirm('Apply this selection to ' + location.origin +
          '? Only use trusted avatars.\n\n' + JSON.stringify(result.selection, null, 2))) {
          message = 'Import cancelled.';
        } else {
          message = client.apply(result.selection).ok ? 'Selection applied. Check Saved sites for bookmarks.' : 'Check your selection.';
        }
      } catch {
        message = 'Could not open this selection. Try again outside VR.';
      }
      menu.refresh();
    }
    const button = (label, onClick) => ({type:'button', label, onClick});
    menu.registerPanel({
      id: 'personal', title: 'Personal',
      getItems() {
        const source = client.getState().source;
        const avatar = document.getElementById('rig')?.components['aw-avatar']?.getState().format;
        return [
          {type:'heading', text: 'Local avatar: ' + (avatar || 'guest') + '   /   ' +
            (source === 'extension' ? 'Extension' : source === 'manual' ? 'Imported' : 'Site defaults')},
          {type:'text', text: message || 'Only use trusted models. Opening another window may interrupt VR.'},
          button('Picker · ' + host, () => choose(false)),
          button('Import selection file', () => choose(true)),
          button('Reset local settings', () => {
            revision++;
            handoff.cancelPending();
            client.reset();
            message = 'Bookmarks kept. Use the extension to change site permissions.';
          }),
          {type:'text', text:'Your site can read imported settings. Avatar selection is local.'}
        ];
      }
    });
    for (const event of ['aw-client-change','aw-avatar-loaded','aw-avatar-fallback']) {
      scene.addEventListener(event, () => { if (menu.isOpen) menu.refresh(); });
    }
  }
  window.addEventListener('DOMContentLoaded', () => {
    const scene = document.querySelector('a-scene');
    if (!scene) return;
    if (scene.hasLoaded) install(scene);
    else scene.addEventListener('loaded', () => install(scene), {once:true});
  }, {once:true});
})();
