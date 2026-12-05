// Ícones do design (24×24). Sempre aria-hidden: o rótulo acessível fica no botão/link.
const svg = (body, { size = 24, fill = "none", stroke = "currentColor", width = 1.8 } = {}) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  home: (o) => svg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>', o),
  calendar: (o) => svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>', o),
  play: (o) => svg('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/>', { fill: "currentColor", stroke: "none", ...o }),
  trend: (o) => svg('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>', o),
  watch: (o) => svg('<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-4h4l1 4M9 18l1 4h4l1-4"/>', o),
  back: (o) => svg('<path d="M15 5l-7 7 7 7"/>', { width: 2, ...o }),
};
