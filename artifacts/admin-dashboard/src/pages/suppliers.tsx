import { useState } from "react";
import { Link } from "wouter";
import { useSuppliers, useDeleteSupplier } from "@/hooks/use-suppliers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Search, Edit2, Trash2, ArrowUpDown, Plus, Check, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";

type SortField = "name" | "email" | "subscriberCount";
type SortOrder = "asc" | "desc";

export default function Suppliers() {
  const { data: suppliers, isLoading } = useSuppliers();
  const deleteMutation = useDeleteSupplier();
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  };

  const filteredSuppliers = suppliers
    ?.filter(sub => 
      sub.name.toLowerCase().includes(search.toLowerCase()) || 
      sub.email.toLowerCase().includes(search.toLowerCase())
    )
    .sort((a, b) => {
      let aValue = a[sortField] || 0;
      let bValue = b[sortField] || 0;
      if (typeof aValue === 'string' && typeof bValue === 'string') {
        aValue = aValue.toLowerCase();
        bValue = bValue.toLowerCase();
      }
      if (aValue < bValue) return sortOrder === "asc" ? -1 : 1;
      if (aValue > bValue) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight">إدارة الموردين</h2>
        <Button asChild className="bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/suppliers/new">
            <Plus className="ml-2 h-4 w-4" /> إضافة مورد
          </Link>
        </Button>
      </div>

      <div className="flex items-center gap-4 max-w-md">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="البحث بالاسم أو الإيميل..." 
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
              <TableHead className="text-right cursor-pointer hover:text-primary" onClick={() => handleSort("email")}>
                <div className="flex items-center gap-1">الإيميل (Netflix) <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-center">الملفات (الأقصى)</TableHead>
              <TableHead className="text-center cursor-pointer hover:text-primary" onClick={() => handleSort("subscriberCount")}>
                <div className="flex items-center justify-center gap-1">المشتركون <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-center">الارتباط بالبوت</TableHead>
              <TableHead className="text-left">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i} className="border-border">
                  <TableCell><Skeleton className="h-4 w-24 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-40 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-12 bg-muted mx-auto" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-12 bg-muted mx-auto" /></TableCell>
                  <TableCell><Skeleton className="h-6 w-24 bg-muted mx-auto" /></TableCell>
                  <TableCell><Skeleton className="h-8 w-16 bg-muted ml-auto" /></TableCell>
                </TableRow>
              ))
            ) : filteredSuppliers?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center h-24 text-muted-foreground">
                  لا يوجد نتائج مطابقة للبحث.
                </TableCell>
              </TableRow>
            ) : (
              filteredSuppliers?.map(sup => (
                <TableRow key={sup.id} className="border-border">
                  <TableCell className="font-medium">{sup.name}</TableCell>
                  <TableCell className="text-muted-foreground" dir="ltr" align="right">{sup.email}</TableCell>
                  <TableCell className="text-center">
                    <Badge variant="secondary">{sup.maxProfiles}</Badge>
                  </TableCell>
                  <TableCell className="text-center font-medium">
                    {sup.subscriberCount || 0}
                  </TableCell>
                  <TableCell className="text-center">
                    {sup.telegramId ? (
                      <span className="text-emerald-500 font-medium flex items-center justify-center gap-1">
                        مرتبط بالبوت <span aria-hidden="true" className="text-xs">✔</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground flex items-center justify-center gap-1">
                        غير مرتبط <span aria-hidden="true" className="text-xs text-destructive">✖</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-left">
                    <div className="flex justify-end gap-2">
                      <Button asChild variant="outline" size="icon" className="h-8 w-8 text-primary border-border hover:bg-primary/10 hover:text-primary">
                        <Link href={`/suppliers/${sup.id}/edit`}>
                          <Edit2 className="h-4 w-4" />
                        </Link>
                      </Button>
                      
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" size="icon" className="h-8 w-8 text-destructive border-border hover:bg-destructive/10 hover:text-destructive">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent dir="rtl">
                          <AlertDialogHeader>
                            <AlertDialogTitle>هل أنت متأكد؟</AlertDialogTitle>
                            <AlertDialogDescription>
                              سيتم حذف المورد "{sup.name}" نهائياً. سيتم إزالة ارتباط هذا المورد من أي مشتركين حاليين (ولكن لن يتم حذف المشتركين).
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
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}