export interface Subscriber {
  id: number;
  code: string | null;
  name: string;
  email: string;
  profileName: string;
  expiryDate: string;
  supplierId: number | null;
  netflixAccountId: number | null;
  netflixEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NetflixAccount {
  id: number;
  supplierId: number;
  email: string;
  password: string;
  maxProfiles: number;
  notes: string;
  expiryDate?: string | null;
  subscriberCount?: number;
  subscribers?: Subscriber[];
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: number;
  name: string;
  telegramId: number | null;
  notes: string;
  subscriberCount?: number;
  accountCount?: number;
  netflixAccounts?: NetflixAccount[];
  subscribers?: Subscriber[];
  createdAt: string;
  updatedAt: string;
}
