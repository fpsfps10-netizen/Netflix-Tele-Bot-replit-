import { useEffect, useState } from "react";
import { useParams, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useSupplier, useCreateSupplier, useUpdateSupplier } from "@/hooks/use-suppliers";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight, Eye, EyeOff } from "lucide-react";

const formSchema = z.object({
  name: z.string().min(1, "اسم المورد مطلوب"),
  email: z.string().email("البريد الإلكتروني غير صالح"),
  password: z.string().min(1, "كلمة المرور مطلوبة"),
  maxProfiles: z.coerce.number().min(1, "يجب أن يكون 1 على الأقل"),
  telegramId: z.coerce.number().nullable().optional(),
  notes: z.string().optional(),
});

export default function SupplierForm() {
  const { id } = useParams<{ id: string }>();
  const isEdit = id !== undefined && id !== "new";
  const [, setLocation] = useLocation();
  const { data: supplier, isLoading } = useSupplier(isEdit ? id : "");
  const createMutation = useCreateSupplier();
  const updateMutation = useUpdateSupplier();
  const { toast } = useToast();
  
  const [showPassword, setShowPassword] = useState(false);

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      maxProfiles: 5,
      telegramId: null,
      notes: "",
    },
  });

  useEffect(() => {
    if (isEdit && supplier) {
      form.reset({
        name: supplier.name,
        email: supplier.email,
        password: supplier.password,
        maxProfiles: supplier.maxProfiles,
        telegramId: supplier.telegramId || null,
        notes: supplier.notes || "",
      });
    }
  }, [supplier, form, isEdit]);

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    // Convert empty values back to null/undefined if needed
    const payload = {
      ...values,
      telegramId: values.telegramId || null,
      notes: values.notes || "",
    };

    if (isEdit) {
      updateMutation.mutate({ id: id!, data: payload }, {
        onSuccess: () => {
          toast({
            title: "تم التحديث",
            description: "تم تحديث بيانات المورد بنجاح.",
          });
          setLocation("/suppliers");
        },
        onError: () => {
          toast({
            title: "خطأ",
            description: "حدث خطأ أثناء تحديث بيانات المورد.",
            variant: "destructive"
          });
        }
      });
    } else {
      createMutation.mutate(payload, {
        onSuccess: () => {
          toast({
            title: "تمت الإضافة",
            description: "تمت إضافة المورد بنجاح.",
          });
          setLocation("/suppliers");
        },
        onError: () => {
          toast({
            title: "خطأ",
            description: "حدث خطأ أثناء إضافة المورد.",
            variant: "destructive"
          });
        }
      });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (isEdit && isLoading) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48 bg-muted" />
        <Card className="bg-card">
          <CardHeader><Skeleton className="h-6 w-32 bg-muted" /></CardHeader>
          <CardContent className="space-y-4">
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-32 w-full bg-muted" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/suppliers")} className="hover:bg-muted">
          <ArrowRight className="h-4 w-4" />
        </Button>
        <h2 className="text-2xl font-bold tracking-tight">
          {isEdit ? "تعديل بيانات المورد" : "إضافة مورد جديد"}
        </h2>
      </div>

      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle>{isEdit ? `بيانات ${supplier?.name}` : "تفاصيل الحساب"}</CardTitle>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" dir="rtl">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>الاسم</FormLabel>
                    <FormControl>
                      <Input placeholder="اسم المورد" {...field} className="bg-background border-input" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>البريد الإلكتروني (Netflix)</FormLabel>
                      <FormControl>
                        <Input placeholder="netflix@example.com" {...field} className="bg-background border-input" dir="ltr" />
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
                      <FormLabel>كلمة المرور (Netflix)</FormLabel>
                      <FormControl>
                        <div className="relative">
                          <Input 
                            type={showPassword ? "text" : "password"} 
                            placeholder="••••••••" 
                            {...field} 
                            className="bg-background border-input pl-10" 
                            dir="ltr" 
                          />
                          <button 
                            type="button" 
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FormField
                  control={form.control}
                  name="maxProfiles"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>الحد الأقصى للملفات</FormLabel>
                      <FormControl>
                        <Input type="number" min="1" max="10" {...field} className="bg-background border-input" dir="ltr" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="telegramId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>معرّف تيليغرام المورد</FormLabel>
                      <FormControl>
                        <Input 
                          type="number" 
                          placeholder="مثال: 123456789" 
                          {...field} 
                          value={field.value || ""} 
                          className="bg-background border-input" 
                          dir="ltr" 
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>ملاحظات (اختياري)</FormLabel>
                    <FormControl>
                      <Textarea 
                        placeholder="أضف أي ملاحظات حول هذا المورد..." 
                        {...field} 
                        value={field.value || ""}
                        className="bg-background border-input resize-none" 
                        rows={4}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex justify-end gap-4 pt-4">
                <Button type="button" variant="outline" onClick={() => setLocation("/suppliers")}>
                  إلغاء
                </Button>
                <Button type="submit" disabled={isPending} className="bg-primary text-primary-foreground hover:bg-primary/90">
                  {isPending ? "جاري الحفظ..." : "حفظ التغييرات"}
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}