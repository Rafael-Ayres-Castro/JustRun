// Ícones do design (24×24). Sempre aria-hidden: o rótulo acessível fica no botão/link.
const svg = (body, { size = 24, fill = "none", stroke = "currentColor", width = 1.8, cls = "" } = {}) =>
  `<svg${cls ? ` class="${cls}"` : ""} width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  home: (o) => svg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>', o),
  calendar: (o) => svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>', o),
  play: (o) => svg('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/>', { fill: "currentColor", stroke: "none", ...o }),
  pause: (o) => svg('<rect x="6" y="5" width="4" height="14" rx="1.5"/><rect x="14" y="5" width="4" height="14" rx="1.5"/>', { fill: "currentColor", stroke: "none", ...o }),
  stop: (o) => svg('<rect x="6" y="6" width="12" height="12" rx="2"/>', { fill: "currentColor", stroke: "none", ...o }),
  flag: (o) => svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>', { width: 2, ...o }),
  trend: (o) => svg('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>', o),
  watch: (o) => svg('<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-4h4l1 4M9 18l1 4h4l1-4"/>', o),
  back: (o) => svg('<path d="M15 5l-7 7 7 7"/>', { width: 2, ...o }),
  next: (o) => svg('<path d="M9 5l7 7-7 7"/>', { width: 2, ...o }),
  plus: (o) => svg('<path d="M12 5v14M5 12h14"/>', { width: 2, ...o }),
  share: (o) => svg('<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>', o),
  layers: (o) => svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', o),
  refresh: (o) => svg('<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>', { width: 2, ...o }),
  cloud: (o) => svg('<path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>', o),
  arrow: (o) => svg('<path d="M5 12h14M13 6l6 6-6 6"/>', { width: 2, ...o }),
  check: (o) => svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', { width: 2.4, ...o }),
  upload: (o) => svg('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>', { width: 2, ...o }),
  alert: (o) => svg('<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.1"/>', { width: 2, ...o }),
  heart: (o) => svg('<path class="ic-fill" d="M12 20.5s-7.5-4.6-7.5-10.3A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.6c0 5.7-7.5 10.3-7.5 10.3z"/>', o),
  comment: (o) => svg('<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.1A8 8 0 1 1 20 12z"/>', o),
  bell: (o) => svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>', o),
  search: (o) => svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', { width: 2, ...o }),
  user: (o) => svg('<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>', o),
  users: (o) => svg('<circle cx="9" cy="8.5" r="3.6"/><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0"/><path d="M15.5 5.3a3.6 3.6 0 0 1 0 6.4M17.5 13.6a6.2 6.2 0 0 1 3.7 5.9"/>', o),
  userPlus: (o) => svg('<circle cx="10" cy="8.5" r="4"/><path d="M2.5 20.5a7.5 7.5 0 0 1 12.6-5.5M19 14v6M16 17h6"/>', o),
  lock: (o) => svg('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>', o),
  globe: (o) => svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5s1.1-6.1 3.5-8.5z"/>', o),
  flame: (o) => svg('<path d="M12 21a6.5 6.5 0 0 0 6.5-6.5c0-4.5-3.5-6-4-10.5-2.5 1.5-4 4-4 6.5-1-.5-1.8-1.5-2-2.5-1.8 1.6-3 4-3 6.5A6.5 6.5 0 0 0 12 21z"/>', o),
  gear: (o) => svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5"/>', o),
  sound: (o) => svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>', o),
  soundOff: (o) => svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>', o),
  image: (o) => svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-9 8.5"/>', o),
  copy: (o) => svg('<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>', o),
  trash: (o) => svg('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>', o),
  send: (o) => svg('<path d="M4 12l16-8-6 16-2.5-6.5z"/>', { width: 2, ...o }),
  close: (o) => svg('<path d="M6 6l12 12M18 6L6 18"/>', { width: 2, ...o }),
  pencil: (o) => svg('<path d="M4 20l1-4.5L16 4.5l3.5 3.5-11 11z"/><path d="M14 7l3.5 3.5"/>', o),
  pin: (o) => svg('<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.3"/>', o),
  trophy: (o) => svg('<path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6H4.5a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4M12 13.5V17M8.5 20.5h7M9.5 17h5v3.5h-5z"/>', o),
  shoe: (o) => svg('<path d="M3 16h15a3 3 0 0 0 3-3v0a2 2 0 0 0-2-2h-4l-3-5H7v5l-4 2z"/><path d="M3 16v3h18v-3"/>', o),
};

// Ícones coloridos das estatísticas (22×22), como no design
const cor = (body) => `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
export const statIcons = {
  dist: cor('<path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" fill="#2563EB"/><circle cx="12" cy="10" r="2.6" fill="#fff"/>'),
  tempo: cor('<circle cx="12" cy="12" r="10" fill="#2563EB"/><path d="M12 7v5l3 2" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  ritmo: cor('<circle cx="12" cy="13" r="9" fill="#A855F7"/><rect x="10" y="1.5" width="4" height="3" rx="1" fill="#A855F7"/><path d="M12 13l3.5-3.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>'),
  fc: cor('<path d="M12 21s-8-5.2-8-11.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 15.8 12 21 12 21z" fill="#EF4444"/>'),
  cadencia: cor('<ellipse cx="8" cy="9" rx="3" ry="5" fill="#14B8A6"/><ellipse cx="16" cy="14" rx="3" ry="5" fill="#14B8A6"/>'),
  elevacao: cor('<path d="M2 20l7-12 4 6 3-4 6 10z" fill="#94A3B8"/>'),
  kcal: cor('<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-4-1-6 1-9z" fill="#F97316"/>'),
};
