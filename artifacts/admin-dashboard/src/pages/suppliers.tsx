import { useState } from "react";
import { Link } from "wouter";
import { useSuppliers, useDeleteSupplier } from "@/hooks/use-suppliers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Search, Edit2, Trash2, ArrowUpDown, Plus, ChevronLeft } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type SortField = "name" | "accountCount" | "subscriberCount";
type SortOrder = "asc" | "desc";

export default function Suppliers() {
  const { data: suppliers, isLoading } = useSuppliers();
  const deleteMutation = useDeleteSupplier();
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortOrder("asc"); }
  };

  const filtered = suppliers
    ?.filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const av = a[sortField] ?? 0;
      const bv = b[sortField] ?? 0;
      if (typeof av === "string" && typeof bv === "string")
        return sortOrder === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
      return sortOrder === "asc" ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight">إدارة الموردين</h2>
        <Button asChild className="bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/suppliers/new"><Plus className="ml-2 h-4 w-4" />إضافة مورد</Link>
        </Button>
      </div>

      <div className="flex items-center gap-4 max-w-md">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="البحث بالاسم..."
            className="pr-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-right cursor-pointer hover:text-primary" onClick={() => handleSort("name")}>
                <div className="flex items-center gap-1">الاسم <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-center cursor-pointer hover:text-primary" onClick={() => handleSort("accountCount")}>
                <div className="flex items-center justify-center gap-1">حسابات Netflix <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-center cursor-pointer hover:text-primary" onClick={() => handleSort("subscriberCount")}>
                <div className="flex items-center justify-center gap-1">الزبائن <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-center">ارتباط البوت</TableHead>
              <TableHead className="text-left">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i} className="border-border">
                  {Array.from({ length: 5 }).map((_, j) => (
                    <TableCell key={j}><Skeleton className="h-4 w-full bg-muted" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : filtered?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center h-24 text-muted-foreground">
                  لا يوجد موردون مطابقون للبحث.
                </TableCell>
              </TableRow>
            ) : filtered?.map((sup) => (
              <TableRow key={sup.id} className="border-border">
                <TableCell className="font-medium">{sup.name}</TableCell>
                <TableCell className="text-center">
                  <Badge variant="secondary">{sup.accountCount ?? 0}</Badge>
                </TableCell>
                <TableCell className="text-center font-medium">{sup.subscriberCount ?? 0}</TableCell>
                <TableCell className="text-center">
                  {sup.telegramId ? (
                    <span className="text-emerald-500 text-sm font-medium">مرتبط</span>
                  ) : (
                    <span className="text-muted-foreground text-sm">غير مرتبط</span>
                  )}
                </TableCell>
                <TableCell className="text-left">
                  <div className="flex justify-end gap-2">
                    <Button asChild variant="outline" size="icon" className="h-8 w-8 text-muted-foreground border-border hover:bg-muted">
                      <Link href={`/suppliers/${sup.id}`}>
                        <ChevronLeft className="h-4 w-4" />
                      </Link>
                    </Button>
                    <Button asChild variant="outline" size="icon" className="h-8 w-8 text-primary border-border hover:bg-primary/10 hover:text-primary">
                      <Link href={`/suppliers/${sup.id}/edit`}><Edit2 className="h-4 w-4" /></Link>
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" size="icon" className="h-8 w-8 text-destructive border-border hover:bg-destructive/10">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent dir="rtl">
                        <AlertDialogHeader>
                          <AlertDialogTitle>هل أنت متأكد؟</AlertDialogTitle>
                          <AlertDialogDescription>
                            سيتم حذف المورد "{sup.name}" وجميع حسابات Netflix المرتبطة به نهائياً.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
                          <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => deleteMutation.mutate(sup.id)}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            {deleteMutation.isPending ? "جاري الحذف..." : "نعم، احذف"}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
