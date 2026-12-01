const publishedMovie = 'https://raw.githubusercontent.com/Agent-Crash-Lab/agent-crash-lab/develop/lot-handoff-acceptance/frontend/dist/lot-handoff-dashboard.mp4';

// The same native player is used in the console, the HBM viewport and the single-file replay.
export function openHandoffMovie({online = false} = {}) {
  const url = online ? publishedMovie : './lot-handoff-dashboard.mp4';
  const opener = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'handoff-film';
  dialog.setAttribute('aria-label', '보류 통지 지연 · 3D 시뮬레이션 영상');
  dialog.innerHTML = `
    <style>
      .handoff-film{color-scheme:dark;color:#eef5f0;background:#101715;border:1px solid #53615c;border-radius:12px;padding:0;width:min(1160px,94vw);max-width:94vw;max-height:94dvh;overflow:auto;box-sizing:border-box;font:14px/1.45 system-ui,sans-serif}
      .handoff-film::backdrop{background:#070c0be8}
      .handoff-film header{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:9px 14px}
      .handoff-film h2{margin:0;color:inherit;font:650 clamp(14px,2vw,18px)/1.4 system-ui,sans-serif}
      .handoff-film button,.handoff-film a{color:inherit;font:inherit}
      .handoff-film button{background:#23302a;border:1px solid #53615c;border-radius:5px;padding:6px 12px;cursor:pointer}
      .handoff-film video{display:block;width:100%;max-height:calc(94dvh - 100px);aspect-ratio:16/9;background:#090c0b;object-fit:contain}
      .handoff-film p{margin:0;padding:9px 14px;font:13px/1.55 system-ui,sans-serif;color:#d8e4de}
      .handoff-film a{color:#c6ed91;text-decoration:underline}
      .handoff-film :focus-visible{outline:2px solid #c6ed91;outline-offset:2px}
    </style>
    <header><h2>보류 통지 지연 · 3D 시뮬레이션</h2><button type="button" autofocus>닫기</button></header>
    <video controls playsinline preload="none" aria-label="HBM 검사값과 로트별 생산 투입 지시 재현"></video>
    <p hidden role="status">영상을 불러오지 못했습니다. <a target="_blank" rel="noopener noreferrer">MP4 파일 열기</a></p>`;
  const video = dialog.querySelector('video');
  const message = dialog.querySelector('p');
  message.querySelector('a').href = url;
  video.onerror = () => { message.hidden = false; };
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    dialog.remove();
    if (opener?.isConnected) opener.focus({preventScroll: true});
  }, {once:true});
  document.body.append(dialog);
  dialog.showModal();
  video.src = url;
  // Some browsers require a second gesture. Their native play button remains available.
  video.play().catch(() => {});
}
