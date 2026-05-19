import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { NetflixAccount } from "../types";

export function useNetflixAccounts(supplierId?: number) {
  const url = supplierId
    ? `/api/netflix-accounts?supplierId=${supplierId}`
    : "/api/netflix-accounts";
  return useQuery<NetflixAccount[]>({
    queryKey: ["netflix-accounts", supplierId ?? "all"],
    queryFn: async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch Netflix accounts");
      return res.json();
    },
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
}

export function useNetflixAccount(id: number | string) {
  return useQuery<NetflixAccount>({
    queryKey: ["netflix-accounts", id],
    queryFn: async () => {
      const res = await fetch(`/api/netflix-accounts/${id}`);
      if (!res.ok) throw new Error("Failed to fetch Netflix account");
      return res.json();
    },
    enabled: !!id,
  });
}

export function useCreateNetflixAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<NetflixAccount>) => {
      const res = await fetch("/api/netflix-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to create Netflix account");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["netflix-accounts"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
    },
  });
}

export function useUpdateNetflixAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: number | string; data: Partial<NetflixAccount> }) => {
      const res = await fetch(`/api/netflix-accounts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to update Netflix account");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["netflix-accounts"] });
    },
  });
}

export function useDeleteNetflixAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number | string) => {
      const res = await fetch(`/api/netflix-accounts/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete Netflix account");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["netflix-accounts"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
    },
  });
}
