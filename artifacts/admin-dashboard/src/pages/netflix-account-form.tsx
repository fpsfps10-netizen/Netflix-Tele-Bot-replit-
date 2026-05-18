import { useEffect, useState } from "react";
import { useParams, useLocation, useSearch } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useCreateNetflixAccount, useUpdateNetflixAccount, useNetflixAccount } from "@/hooks/use-netflix-accounts";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

const formSchema = z.object({
  supplierId: z.coerce.number().min(1, "المورد مطلوب"),
  email: z.string().email("البريد الإلكتروني غير صالح"),
  password: z.string().min(1, "كلمة المرور مطلوبة"),
  maxProfiles: z.coerce.number().min(1, "يجب أن يكون 1 على الأقل"),
  notes: z.string().optional(),
  expiryDate: z.string().optional(),
});

export default function NetflixAccountForm() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const [, setLocation] = useLocation();
  const search = useSearch();
  const searchParams = new URLSearchParams(search);
  const initialSupplierId = searchParams.get("supplierId");
  
  const { data: account, isLoading: isFetching } = useNetflixAccount(id || "");
  const createMutation = useCreateNetflixAccount();
  const updateMutation = useUpdateNetflixAccount();
  const { toast } = useToast();

  const [showPassword, setShowPassword] = useState(false);

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      supplierId: initialSupplierId ? Number(initialSupplierId) : 0,
      email: "",
      password: "",
      maxProfiles: 5,
      notes: "",
      expiryDate: "",
    },
  });

  useEffect(() => {
    if (isEdit && account) {
      form.reset({
        supplierId: account.supplierId,
        email: account.email,
        password: account.password,
        maxProfiles: account.maxProfiles,
        notes: account.notes || "",
        expiryDate: account.expiryDate || "",
      });
    }
  }, [isEdit, account, form]);

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    if (isEdit) {
      updateMutation.mutate({ id, data: values }, {
        onSuccess: () => {
          toast({ title: "تم التحديث", description: "تم تحديث حساب Netflix بنجاح." });
          setLocation(`/suppliers/${values.supplierId}`);
        },
        onError: () => {
          toast({ title: "خطأ", description: "حدث خطأ أثناء تحديث الحساب.", variant: "destructive" });
        }
      });
    } else {
      createMutation.mutate(values, {
        onSuccess: () => {
          toast({ title: "تمت الإضافة", description: "تمت إضافة حساب Netflix بنجاح." });
          setLocation(`/suppliers/${values.supplierId}`);
        },
        onError: () => {
          toast({ title: "خطأ", description: "حدث خطأ أثناء إضافة الحساب.", variant: "destructive" });
        }
      });
    }
  };

  const isLoading = isEdit && isFetching;
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const handleCancel = () => {
    const sId = form.getValues().supplierId;
    if (sId) {
      setLocation(`/suppliers/${sId}`);
    } else {
      setLocation("/suppliers");
    }
  };

  if (isLoading) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48 bg-muted" />
        <Card className="bg-card"><CardContent className="p-6 space-y-4"><Skeleton className="h-10 w-full bg-muted" /><Skeleton className="h-10 w-full bg-muted" /></CardContent></Card>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={handleCancel} className="hover:bg-muted">
          <ArrowRight className="h-4 w-4" />
        </Button>
        <h2 className="text-2xl font-bold tracking-tight">
          {isEdit ? "تعديل حساب Netflix" : "إضافة حساب Netflix"}
        </h2>
      </div>

      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle>بيانات الحساب</CardTitle>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" dir="rtl">
              {/* Hidden supplierId field handled by defaultValues/reset */}
              
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>إيميل Netflix</FormLabel>
                    <FormControl>
                      <Input placeholder="account@example.com" {...field} className="bg-background border-input" dir="ltr" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>كلمة المرور</FormLabel>
                    <div className="relative">
                      <FormControl>
                        <Input 
                          type={showPassword ? "text" : "password"} 
                          placeholder="••••••••" 
                          {...field} 
                          className="bg-background border-input pl-10" 
                          dir="ltr" 
                        />
                      </FormControl>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute left-1 top-1 h-8 w-8 text-muted-foreground hover:text-foreground"
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={form.control}
                name="maxProfiles"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>عدد الملفات الأقصى</FormLabel>
                    <FormControl>
                      <Input type="number" min="1" {...field} className="bg-background border-input" dir="ltr" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="expiryDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>تاريخ انتهاء الحساب (اختياري)</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} className="bg-background border-input" dir="ltr" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>ملاحظات (اختياري)</FormLabel>
                    <FormControl>
                      <Textarea placeholder="أي ملاحظات إضافية حول الحساب..." {...field} className="bg-background border-input resize-none min-h-[100px]" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex justify-end gap-4 pt-4">
                <Button type="button" variant="outline" onClick={handleCancel}>
                  إلغاء
                </Button>
                <Button type="submit" disabled={isSubmitting} className="bg-primary text-primary-foreground hover:bg-primary/90">
                  {isSubmitting ? "جاري الحفظ..." : "حفظ البيانات"}
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
