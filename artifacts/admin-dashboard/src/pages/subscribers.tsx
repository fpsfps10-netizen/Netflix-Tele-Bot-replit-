import { useState } from "react";
import { Link } from "wouter";
import { useSubscribers, useDeleteSubscriber } from "@/hooks/use-subscribers";
import { usePromoteToSupplier } from "@/hooks/use-suppliers";
import { getExpiryStatus } from "@/lib/date-utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Search, Edit2, Trash2, ArrowUpDown, Star } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

type SortField = "name" | "expiryDate" | "profileName";
type SortOrder = "asc" | "desc";

export default function Subscribers() {
  const { data: subscribers, isLoading } = useSubscribers();
  const deleteMutation = useDeleteSubscriber();
  const promoteMutation = usePromoteToSupplier();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("expiryDate");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  };

  const filteredSubscribers = subscribers
    ?.filter(sub => 
      sub.name.toLowerCase().includes(search.toLowerCase()) || 
      sub.email.toLowerCase().includes(search.toLowerCase()) ||
      sub.profileName.toLowerCase().includes(search.toLowerCase())
    )
    .sort((a, b) => {
      const aValue = a[sortField];
      const bValue = b[sortField];
      if (aValue < bValue) return sortOrder === "asc" ? -1 : 1;
      if (aValue > bValue) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tight">إدارة المشتركين</h2>
      </div>

      <div className="flex items-center gap-4 max-w-md">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="البحث بالاسم، الإيميل، أو الملف الشخصي..." 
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
              <TableHead className="text-right">الإيميل</TableHead>
              <TableHead className="text-right cursor-pointer hover:text-primary" onClick={() => handleSort("profileName")}>
                <div className="flex items-center gap-1">الملف الشخصي <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-right cursor-pointer hover:text-primary" onClick={() => handleSort("expiryDate")}>
                <div className="flex items-center gap-1">تاريخ الانتهاء <ArrowUpDown className="h-3 w-3" /></div>
              </TableHead>
              <TableHead className="text-right">الحالة</TableHead>
              <TableHead className="text-left">إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i} className="border-border">
                  <TableCell><Skeleton className="h-4 w-24 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-32 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-24 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16 bg-muted" /></TableCell>
                  <TableCell><Skeleton className="h-8 w-16 bg-muted ml-auto" /></TableCell>
                </TableRow>
              ))
            ) : filteredSubscribers?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center h-24 text-muted-foreground">
                  لا يوجد نتائج مطابقة للبحث.
                </TableCell>
              </TableRow>
            ) : (
              filteredSubscribers?.map(sub => {
                const { status, daysRemaining } = getExpiryStatus(sub.expiryDate);
                const isWarning = status === "warning";
                const isExpired = status === "expired";
                
                return (
                  <TableRow key={sub.id} className={`border-border ${isExpired ? 'bg-destructive/10' : isWarning ? 'bg-amber-500/10' : ''}`}>
                    <TableCell className="font-medium">{sub.name}</TableCell>
                    <TableCell className="text-muted-foreground">{sub.email}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="bg-muted text-foreground border-border">{sub.profileName}</Badge>
                    </TableCell>
                    <TableCell dir="ltr" className="text-right">{sub.expiryDate}</TableCell>
                    <TableCell>
                      <span className={`font-bold ${isExpired ? 'text-destructive' : isWarning ? 'text-amber-500' : 'text-emerald-500'}`}>
                        {isExpired ? "منتهي" : `متبقي ${daysRemaining} يوم`}
                      </span>
                    </TableCell>
                    <TableCell className="text-left">
                      <div className="flex justify-end gap-2">
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="outline" size="icon" title="ترقية إلى مورد" className="h-8 w-8 text-amber-500 border-border hover:bg-amber-500/10 hover:text-amber-500">
                              <Star className="h-4 w-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent dir="rtl">
                            <AlertDialogHeader>
                              <AlertDialogTitle>ترقية إلى مورد؟</AlertDialogTitle>
                              <AlertDialogDescription>
                                سيتم ترقية المشترك "{sub.name}" إلى مورد. سيتم إنشاء سجل مورد جديد مرتبط بحساب هذا المشترك.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
                              <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
                              <AlertDialogAction 
                                onClick={() => {
                                  promoteMutation.mutate(sub.id, {
                                    onSuccess: () => {
                                      toast({ title: "تمت الترقية", description: "تمت ترقية المشترك إلى مورد بنجاح." });
                                    }
                                  });
                                }}
                                className="bg-amber-500 text-white hover:bg-amber-600"
                              >
                                {promoteMutation.isPending ? "جاري الترقية..." : "نعم، قم بالترقية"}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      
                        <Button asChild variant="outline" size="icon" className="h-8 w-8 text-primary border-border hover:bg-primary/10 hover:text-primary">
                          <Link href={`/subscribers/${sub.id}/edit`}>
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
                                سيتم حذف المشترك "{sub.name}" نهائياً من قاعدة البيانات. لا يمكن التراجع عن هذا الإجراء.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
                              <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
                              <AlertDialogAction 
                                onClick={() => deleteMutation.mutate(sub.id)}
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
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
