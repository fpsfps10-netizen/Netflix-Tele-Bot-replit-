export interface Subscriber {
  id: number;
  name: string;
  email: string;
  profileName: string;
  expiryDate: string;
  supplierId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: number;
  name: string;
  email: string;
  password: string;
  maxProfiles: number;
  telegramId: number | null;
  notes: string;
  subscriberCount?: number;
  subscribers?: Subscriber[];
  createdAt: string;
  updatedAt: string;
}
