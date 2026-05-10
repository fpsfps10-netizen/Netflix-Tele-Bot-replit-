import { useState } from "react";
import { Link } from "wouter";
import { useSubscribers, useDeleteSubscriber } from "@/hooks/use-subscribers";
import { usePromoteToSupplier } from "@/hooks/use-suppliers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Search, Edit2, Trash2, Star, ChevronDown, ChevronUp, Mail } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { Subscriber } from "@/types";

function expiryInfo(expiryDate: string) {
  if (!expiryDate) return { label: "غير مفعّل", color: "text-muted-foreground", bg: "" };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const exp = new Date(expiryDate); exp.setHours(0, 0, 0, 0);
  const diff = Math.ceil((exp.getTime() - today.getTime()) / 86400000);
  if (diff < 0) return { label: "منتهي", color: "text-destructive font-bold", bg: "bg-destructive/5" };
  if (diff <= 7) return { label: `${diff} يوم`, color: "text-amber-400 font-bold", bg: "bg-amber-500/5" };
  return { label: `${diff} يوم`, color: "text-emerald-400 font-bold", bg: "" };
}

function SubscriberRow({
  sub,
  onDelete,
  onPromote,
  deletePending,
  promotePending,
}: {
  sub: Subscriber;
  onDelete: (id: number) => void;
  onPromote: (id: number) => void;
  deletePending: boolean;
  promotePending: boolean;
}) {
  const { label, color, bg } = expiryInfo(sub.expiryDate);
  return (
    <div className={`flex items-center justify-between px-4 py-3 border-b border-border last:border-0 ${bg}`}>
      <div className="flex items-center gap-3 min-w-0 flex-1 flex-wrap">
        {/* Unique code badge — primary identifier */}
        {sub.code && (
          <span
            className="font-mono text-xs font-bold bg-primary/15 text-primary border border-primary/30 rounded px-2 py-0.5 shrink-0 select-all"
            title="الرمز التعريفي"
          >
            {sub.code}
          </span>
        )}
        <span className="font-medium text-foreground truncate">{sub.name}</span>
        {sub.profileName && (
          <Badge variant="outline" className="bg-muted text-foreground border-border shrink-0 text-xs">
            {sub.profileName}
          </Badge>
        )}
        {sub.expiryDate && (
          <span className="text-muted-foreground text-xs shrink-0" dir="ltr">{sub.expiryDate}</span>
        )}
        <span className={`text-xs shrink-0 ${color}`}>{label}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0 mr-3">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-amber-500 hover:bg-amber-500/10" title="ترقية إلى مورد">
              <Star className="h-3.5 w-3.5" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent dir="rtl">
            <AlertDialogHeader>
              <AlertDialogTitle>ترقية إلى مورد؟</AlertDialogTitle>
              <AlertDialogDescription>
                سيتم ترقية "{sub.name}" ({sub.code}) إلى مورد وإنشاء سجل مورد مرتبط بحساب تيليغرامه.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
              <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
              <AlertDialogAction onClick={() => onPromote(sub.id)} className="bg-amber-500 text-white hover:bg-amber-600">
                {promotePending ? "جاري الترقية..." : "نعم، ارقِّه"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Button asChild variant="ghost" size="icon" className="h-8 w-8 text-primary hover:bg-primary/10">
          <Link href={`/subscribers/${sub.id}/edit`}><Edit2 className="h-3.5 w-3.5" /></Link>
        </Button>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent dir="rtl">
            <AlertDialogHeader>
              <AlertDialogTitle>حذف المشترك؟</AlertDialogTitle>
              <AlertDialogDescription>
                سيتم حذف "{sub.name}" ({sub.code}) نهائياً. لا يمكن التراجع عن هذا الإجراء.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
              <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
              <AlertDialogAction onClick={() => onDelete(sub.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                {deletePending ? "جاري الحذف..." : "نعم، احذف"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

function AccountGroup({
  email,
  subscribers,
  onDelete,
  onPromote,
  deletePending,
  promotePending,
}: {
  email: string | null;
  subscribers: Subscriber[];
  onDelete: (id: number) => void;
  onPromote: (id: number) => void;
  deletePending: boolean;
  promotePending: boolean;
}) {
  const [open, setOpen] = useState(true);

  const expiredCount = subscribers.filter((s) => {
    if (!s.expiryDate) return false;
    const exp = new Date(s.expiryDate); exp.setHours(0, 0, 0, 0);
    return exp < new Date(new Date().setHours(0, 0, 0, 0));
  }).length;

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/50 transition-colors"
        onClick={() => setOpen((v) => !v)}
      >
        <div className="flex items-center gap-3">
          <Mail className="h-4 w-4 text-primary shrink-0" />
          {email ? (
            <span className="font-semibold text-foreground" dir="ltr">{email}</span>
          ) : (
            <span className="text-muted-foreground font-medium">بدون حساب Netflix مرتبط</span>
          )}
          <Badge variant="secondary" className="text-xs">{subscribers.length} زبون</Badge>
          {expiredCount > 0 && (
            <Badge variant="destructive" className="text-xs">{expiredCount} منتهي</Badge>
          )}
        </div>
        {open
          ? <ChevronUp className="h-4 w-4 text-muted-foreground" />
          : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
      </button>

      {open && (
        <div className="border-t border-border">
          {subscribers.map((sub) => (
            <SubscriberRow
              key={sub.id}
              sub={sub}
              onDelete={onDelete}
              onPromote={onPromote}
              deletePending={deletePending}
              promotePending={promotePending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function Subscribers() {
  const { data: subscribers, isLoading } = useSubscribers();
  const deleteMutation = useDeleteSubscriber();
  const promoteMutation = usePromoteToSupplier();
  const { toast } = useToast();
  const [search, setSearch] = useState("");

  const filtered = subscribers?.filter((s) => {
    const q = search.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      (s.code ?? "").toLowerCase().includes(q) ||
      (s.netflixEmail ?? s.email ?? "").toLowerCase().includes(q) ||
      s.profileName.toLowerCase().includes(q)
    );
  }) ?? [];

  // Group by Netflix email
  const groups = new Map<string | null, Subscriber[]>();
  for (const sub of filtered) {
    const key = sub.netflixEmail ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(sub);
  }

  const sortedGroups = [...groups.entries()].sort(([a], [b]) => {
    if (a === null && b !== null) return 1;
    if (a !== null && b === null) return -1;
    return (a ?? "").localeCompare(b ?? "");
  });

  const handleDelete = (id: number) => {
    deleteMutation.mutate(id, {
      onSuccess: () => toast({ title: "تم الحذف", description: "تم حذف المشترك بنجاح." }),
      onError: () => toast({ title: "خطأ", description: "حدث خطأ أثناء الحذف.", variant: "destructive" }),
    });
  };

  const handlePromote = (id: number) => {
    promoteMutation.mutate(id, {
      onSuccess: () => toast({ title: "تمت الترقية", description: "تمت ترقية المشترك إلى مورد بنجاح." }),
      onError: () => toast({ title: "خطأ", description: "حدث خطأ أثناء الترقية.", variant: "destructive" }),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight">إدارة المشتركين</h2>
        <span className="text-sm text-muted-foreground">{subscribers?.length ?? 0} مشترك</span>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="ابحث بالرمز (MRN-XXXX)، الاسم، أو الإيميل..."
          className="pr-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full bg-muted rounded-lg" />
          ))}
        </div>
      ) : sortedGroups.length === 0 ? (
        <div className="rounded-lg border border-border bg-card flex items-center justify-center h-32 text-muted-foreground">
          لا يوجد نتائج مطابقة للبحث.
        </div>
      ) : (
        <div className="space-y-3">
          {sortedGroups.map(([email, subs]) => (
            <AccountGroup
              key={email ?? "__no_account__"}
              email={email}
              subscribers={subs}
              onDelete={handleDelete}
              onPromote={handlePromote}
              deletePending={deleteMutation.isPending}
              promotePending={promoteMutation.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}
