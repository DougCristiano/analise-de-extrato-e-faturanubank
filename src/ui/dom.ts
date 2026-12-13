/** Escapa texto para HTML. */
export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function $(sel: string, root: ParentNode = document): HTMLElement | null {
  return root.querySelector(sel);
}

let toastHost: HTMLElement | null = null;

export function toast(msg: string, kind: 'ok' | 'error' | 'info' = 'ok', ms = 4200): void {
  if (!toastHost) {
    toastHost = document.createElement('div');
    toastHost.className = 'toasts';
    toastHost.setAttribute('role', 'status');
    toastHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastHost);
  }
  // um aviso novo substitui os antigos (não fica um erro já resolvido ao lado do “pronto”) e os repetidos
  for (const old of [...toastHost.children]) if (kind !== 'error' || old.textContent === msg) old.remove();
  const el = document.createElement('div');
  el.className = `toast ${kind === 'ok' ? '' : kind}`;
  el.textContent = msg;
  toastHost.appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? ms * 2 : ms);
}

/** Tooltip único que segue o mouse sobre elementos com [data-tip]. */
export function installTooltip(): void {
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let current: Element | null = null;
  const place = (e: MouseEvent) => {
    const pad = 14;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  };
  document.addEventListener('mousemove', (e) => {
    const t = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
    if (t !== current) {
      current = t;
      if (t) {
        tip.textContent = t.getAttribute('data-tip');
        tip.classList.add('show');
      } else tip.classList.remove('show');
    }
    if (current) place(e);
  });
  document.addEventListener('scroll', () => tip.classList.remove('show'), true);
}
