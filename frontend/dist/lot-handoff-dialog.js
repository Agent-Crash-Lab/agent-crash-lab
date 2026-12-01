export function openLotHandoffDialog(session) {
  const dialog = document.createElement('dialog');
  dialog.className = 'lot-handoff-dialog';
  dialog.setAttribute('aria-label','품질·생산 로트 인수시험');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary';
  close.textContent = '워크스페이스로 돌아가기';
  close.onclick = () => dialog.close();
  const frame = document.createElement('iframe');
  frame.title = '로트 인수시험';
  frame.src = './lot-handoff.html';
  frame.addEventListener('load', () => {
    if (!session || frame.contentWindow?.location.href !== frame.src) return;
    const {access_token,user_id,roles} = session;
    frame.contentWindow.postMessage({
      type:'oops-lot-handoff-session',session:{access_token,user_id,roles},
    },location.origin);
  }, {once:true});
  dialog.append(close,frame);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  dialog.showModal();
}
