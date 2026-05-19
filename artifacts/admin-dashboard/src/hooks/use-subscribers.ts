import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Subscriber } from "../types";

export function useSubscribers() {
  return useQuery<Subscriber[]>({
    queryKey: ["subscribers"],
    queryFn: async () => {
      const res = await fetch("/api/subscribers");
      if (!res.ok) throw new Error("Failed to fetch subscribers");
      return res.json();
    },
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
}

export function useSubscriber(id: number | string) {
  return useQuery<Subscriber>({
    queryKey: ["subscribers", id],
    queryFn: async () => {
      const res = await fetch(`/api/subscribers/${id}`);
      if (!res.ok) throw new Error("Failed to fetch subscriber");
      return res.json();
    },
    enabled: !!id,
  });
}

export function useUpdateSubscriber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: number | string; data: Partial<Subscriber> }) => {
      const res = await fetch(`/api/subscribers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to update subscriber");
      return res.json();
    },
    onSuccess: (updatedSubscriber) => {
      queryClient.setQueryData(["subscribers", updatedSubscriber.id], updatedSubscriber);
      queryClient.invalidateQueries({ queryKey: ["subscribers"] });
    },
  });
}

export function useDeleteSubscriber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number | string) => {
      const res = await fetch(`/api/subscribers/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete subscriber");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["subscribers"] });
    },
  });
}
