export interface CardState {
  sold: boolean;
  timestamp: string | null;
  seller: string | null;
}

export interface BingoState {
  cards: Record<string, CardState>;
  config: {
    totalCards: number;
    pricePerCard: number;
    utility: number;
  };
}

export interface UserSession {
  role: 'auxiliar' | 'administrador';
  name: string;
}
