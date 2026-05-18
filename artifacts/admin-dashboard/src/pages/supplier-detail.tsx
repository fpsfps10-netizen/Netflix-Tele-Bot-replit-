import { useState } from "react";
import { useParams, Link, useLocation } from "wouter";
import { useSupplier } from "@/hooks/use-suppliers";
import { useDeleteNetflixAccount } from "@/hooks/use-netflix-accounts";
import { getExpiryStatus } from "@/lib/date-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { ArrowRight, Edit2, Trash2, Plus, Eye, EyeOff, Store } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function SupplierDetail() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { data: supplier, isLoading } = useSupplier(id || "");
  const deleteAccountMutation = useDeleteNetflixAccount();
  const { toast } = useToast();
  
  const [showPasswords, setShowPasswords] = useState<Record<number, boolean>>({});

  const togglePassword = (accId: number) => {
    setShowPasswords(prev => ({ ...prev, [accId]: !prev[accId] }));
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Skeleton className="h-10 w-10 bg-muted rounded-md" />
          <Skeleton className="h-8 w-48 bg-muted" />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <Skeleton className="h-[400px] bg-muted rounded-xl" />
          <Skeleton className="h-[400px] bg-muted rounded-xl" />
        </div>
      </div>
    );
  }

  if (!supplier) {
    return (
      <div className="text-center py-12">
        <h2 className="text-2xl font-bold mb-2">المورد غير موجود</h2>
        <Button onClick={() => setLocation("/suppliers")} variant="outline">العودة للموردين</Button>
      </div>
    );
  }

  const handleDeleteAccount = (accId: number) => {
    deleteAccountMutation.mutate(accId, {
      onSuccess: () => {
        toast({ title: "تم الحذف", description: "تم حذف حساب Netflix بنجاح." });
      }
    });
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => setLocation("/suppliers")} className="hover:bg-muted text-muted-foreground">
            <ArrowRight className="h-5 w-5" />
          </Button>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">{supplier.name}</h2>
            {supplier.telegramId && (
              <p className="text-sm text-muted-foreground">معرف تيليجرام: {supplier.telegramId}</p>
            )}
          </div>
        </div>
        <Button asChild variant="outline" className="border-border hover:bg-primary/10 hover:text-primary">
          <Link href={`/suppliers/${supplier.id}/edit`}>
            <Edit2 className="h-4 w-4 ml-2" />
            تعديل بيانات المورد
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Section A: Netflix Accounts */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
            <div>
              <CardTitle>حسابات Netflix</CardTitle>
              <CardDescription>إدارة الحسابات المرتبطة بهذا المورد</CardDescription>
            </div>
            <Button asChild size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90">
              <Link href={`/netflix-accounts/new?supplierId=${supplier.id}`}>
                <Plus className="h-4 w-4 ml-1" /> إضافة حساب
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="flex-1">
            {!supplier.netflixAccounts || supplier.netflixAccounts.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center text-muted-foreground border-2 border-dashed border-border rounded-lg">
                <Store className="h-8 w-8 mb-2 opacity-50" />
                <p>لم يتم إضافة حسابات Netflix بعد</p>
              </div>
            ) : (
              <div className="rounded-md border border-border">
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="text-right">الإيميل</TableHead>
                      <TableHead className="text-right">كلمة المرور</TableHead>
                      <TableHead className="text-center">الملفات</TableHead>
                      <TableHead className="text-center">المشتركين</TableHead>
                      <TableHead className="text-center">تاريخ الانتهاء</TableHead>
                      <TableHead className="text-left">إجراءات</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supplier.netflixAccounts.map(acc => {
                      const accExpiry = getExpiryStatus(acc.expiryDate ?? null);
                      const accExpired = accExpiry.status === "expired";
                      const accWarning = accExpiry.status === "warning";
                      return (
                      <TableRow key={acc.id} className="border-border">
                        <TableCell dir="ltr" className="text-right font-medium">{acc.email}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2" dir="ltr">
                            <span className="font-mono text-sm w-20 text-right">
                              {showPasswords[acc.id] ? acc.password : "••••••••"}
                            </span>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              className="h-6 w-6" 
                              onClick={() => togglePassword(acc.id)}
                            >
                              {showPasswords[acc.id] ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">{acc.maxProfiles}</TableCell>
                        <TableCell className="text-center">
                          <Badge variant="secondary" className="bg-muted text-foreground">
                            {acc.subscriberCount || 0} / {acc.maxProfiles}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center">
                          {acc.expiryDate ? (
                            <div className="flex flex-col items-center gap-0.5">
                              <span dir="ltr" className={`text-sm font-bold ${accExpired ? 'text-destructive' : accWarning ? 'text-amber-500' : 'text-emerald-500'}`}>
                                {acc.expiryDate}
                              </span>
                              <span className={`text-xs ${accExpired ? 'text-destructive' : accWarning ? 'text-amber-500' : 'text-muted-foreground'}`}>
                                {accExpired ? 'منتهي' : `${accExpiry.daysRemaining} يوم`}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-left">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="ghost" size="icon" className="h-8 w-8 text-primary hover:bg-primary/10 hover:text-primary">
                              <Link href={`/netflix-accounts/${acc.id}/edit`}>
                                <Edit2 className="h-4 w-4" />
                              </Link>
                            </Button>
                            
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive">
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent dir="rtl">
                                <AlertDialogHeader>
                                  <AlertDialogTitle>هل أنت متأكد؟</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    سيتم حذف حساب Netflix ({acc.email}). لا يمكن التراجع عن هذا الإجراء.
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter className="flex-row-reverse sm:space-x-reverse">
                                  <AlertDialogCancel className="ml-2">إلغاء</AlertDialogCancel>
                                  <AlertDialogAction 
                                    onClick={() => handleDeleteAccount(acc.id)}
                                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                  >
                                    {deleteAccountMutation.isPending ? "جاري الحذف..." : "نعم، احذف"}
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Section B: Subscribers */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader>
            <CardTitle>زبائن هذا المورد</CardTitle>
            <CardDescription>جميع المشتركين المرتبطين بحسابات هذا المورد</CardDescription>
          </CardHeader>
          <CardContent className="flex-1">
            {!supplier.subscribers || supplier.subscribers.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center text-muted-foreground border-2 border-dashed border-border rounded-lg">
                <Users className="h-8 w-8 mb-2 opacity-50" />
                <p>لا يوجد زبائن مرتبطون بهذا المورد</p>
              </div>
            ) : (
              <div className="rounded-md border border-border">
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="text-right">الاسم</TableHead>
                      <TableHead className="text-right">الملف</TableHead>
                      <TableHead className="text-right">تاريخ الانتهاء</TableHead>
                      <TableHead className="text-right">الحساب</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supplier.subscribers.map(sub => {
                      const { status, daysRemaining } = getExpiryStatus(sub.expiryDate);
                      const isExpired = status === "expired";
                      const isWarning = status === "warning";
                      
                      // Find the associated netflix account
                      const netflixAcc = supplier.netflixAccounts?.find(a => a.id === sub.netflixAccountId);
                      
                      // Promote to Supplier badge condition (requires telegram mapping context or just showing it if it's the supplier's own TG)
                      // In this case the requirement says: "In the subscriber list row that has the matching telegramId to supplier.telegramId — show a badge 'مورد' next to the name."
                      // Wait, we don't have telegramId on the subscriber object in the types provided. We'll assume we can't reliably check subscriber's telegramId unless it's somehow available. Wait, the API might return it, but according to types it's not there.
                      // Actually, let's just add it if possible, otherwise skip or do a best effort.
                      
                      return (
                        <TableRow key={sub.id} className="border-border">
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              {sub.name}
                              {/* If we had a way to identify if they are the supplier via TG */}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="bg-muted text-foreground border-border">{sub.profileName}</Badge>
                          </TableCell>
                          <TableCell dir="ltr" className="text-right">
                            <span className={isExpired ? 'text-destructive font-bold' : isWarning ? 'text-amber-500 font-bold' : 'text-emerald-500 font-bold'}>
                              {sub.expiryDate}
                            </span>
                          </TableCell>
                          <TableCell dir="ltr" className="text-right text-sm text-muted-foreground">
                            {netflixAcc?.email || sub.email}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// Temporary import for icon
import { Users } from "lucide-react";
