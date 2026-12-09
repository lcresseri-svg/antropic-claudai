export const DEFAULT_CATEGORIES = [
  // Expense
  { id: 'spesa',        label: 'Spesa',        icon: '🛒', color: '#8A9270', kind: 'expense' as const },
  { id: 'casa',         label: 'Casa',         icon: '🏠', color: '#E6B95C', kind: 'expense' as const },
  { id: 'ristoranti',   label: 'Ristoranti',   icon: '🍽️', color: '#D4956A', kind: 'expense' as const },
  { id: 'trasporti',    label: 'Trasporti',    icon: '🚗', color: '#7B9E87', kind: 'expense' as const },
  { id: 'shopping',     label: 'Shopping',     icon: '🛍️', color: '#B5A8C8', kind: 'expense' as const },
  { id: 'salute',       label: 'Salute',       icon: '🩺', color: '#E08B8B', kind: 'expense' as const },
  { id: 'abbonamenti',  label: 'Abbonamenti',  icon: '🔁', color: '#88B0C0', kind: 'expense' as const },
  { id: 'altro',        label: 'Altro',        icon: '•',  color: '#9A9A9A', kind: 'expense' as const },
  // Income
  { id: 'stipendio',    label: 'Stipendio',    icon: '💼', color: '#6FA8DC', kind: 'income' as const },
  { id: 'freelance',    label: 'Freelance',    icon: '💻', color: '#6BAA8E', kind: 'income' as const },
  { id: 'dividendi',    label: 'Dividendi',    icon: '💹', color: '#C9B05B', kind: 'income' as const },
  { id: 'rimborso',     label: 'Rimborso',     icon: '↩️', color: '#9DB85B', kind: 'income' as const },
  { id: 'altro_in',     label: 'Altro',        icon: '•',  color: '#9A9A9A', kind: 'income' as const },
  // Investment
  { id: 'azioni_etf',   label: 'Azioni / ETF', icon: '📈', color: '#E6B95C', kind: 'investment' as const },
  { id: 'crypto',       label: 'Crypto',       icon: '₿',  color: '#E0A05C', kind: 'investment' as const },
  { id: 'obbligazioni', label: 'Obbligazioni', icon: '🏛️', color: '#8FB0A0', kind: 'investment' as const },
  { id: 'fondi',        label: 'Fondi',        icon: '🏦', color: '#B0A0C8', kind: 'investment' as const },
  // Transfer
  { id: 'trasferimento',label: 'Trasferimento',icon: '⇄',  color: '#88B0C0', kind: 'transfer' as const },
];

export const DEFAULT_ACCOUNTS = [
  { id: 'conto_corrente',     label: 'Conto Corrente',  icon: '🏦', color: '#6FA8DC' },
  { id: 'conto_risparmio',    label: 'Conto Risparmio', icon: '💰', color: '#8A9270' },
  { id: 'carta_credito',      label: 'Carta di Credito',icon: '💳', color: '#B5A8C8' },
  { id: 'contanti',           label: 'Contanti',        icon: '💵', color: '#E6B95C' },
  { id: 'conto_investimenti', label: 'Investimenti',    icon: '📊', color: '#D4956A', isInvestment: true },
];
