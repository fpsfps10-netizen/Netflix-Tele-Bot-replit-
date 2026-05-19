import { useEffect } from "react";
import { useParams, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useSubscriber, useUpdateSubscriber } from "@/hooks/use-subscribers";
import { useSuppliers } from "@/hooks/use-suppliers";
import { useNetflixAccounts } from "@/hooks/use-netflix-accounts";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight } from "lucide-react";

const formSchema = z.object({
  email: z.string().email("البريد الإلكتروني غير صالح"),
  profileName: z.string().optional().default(""),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "الصيغة يجب أن تكون YYYY-MM-DD"),
  supplierId: z.coerce.number().nullable().optional(),
  netflixAccountId: z.coerce.number().nullable().optional(),
});

export default function EditSubscriber() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { data: subscriber, isLoading } = useSubscriber(id || "");
  const { data: suppliers } = useSuppliers();
  const { data: netflixAccounts } = useNetflixAccounts();
  const updateMutation = useUpdateSubscriber();
  const { toast } = useToast();

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      email: "",
      profileName: "",
      expiryDate: "",
      supplierId: null,
      netflixAccountId: null,
    },
  });

  useEffect(() => {
    if (subscriber) {
      form.reset({
        email: subscriber.email,
        profileName: subscriber.profileName,
        expiryDate: subscriber.expiryDate,
        supplierId: subscriber.supplierId || null,
        netflixAccountId: subscriber.netflixAccountId || null,
      });
    }
  }, [subscriber, form]);

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    if (!id) return;
    
    // Convert empty string/0 to null for supplierId if needed, though coerce should handle it
    const data = {
      ...values,
      supplierId: values.supplierId ? values.supplierId : null,
      netflixAccountId: values.netflixAccountId ? values.netflixAccountId : null,
    };
    
    updateMutation.mutate({ id, data }, {
      onSuccess: () => {
        toast({
          title: "تم التحديث",
          description: "تم تحديث بيانات المشترك بنجاح.",
        });
        setLocation("/subscribers");
      },
      onError: () => {
        toast({
          title: "خطأ",
          description: "حدث خطأ أثناء تحديث بيانات المشترك.",
          variant: "destructive"
        });
      }
    });
  };

  if (isLoading) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48 bg-muted" />
        <Card className="bg-card">
          <CardHeader><Skeleton className="h-6 w-32 bg-muted" /></CardHeader>
          <CardContent className="space-y-4">
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/subscribers")} className="hover:bg-muted">
          <ArrowRight className="h-4 w-4" />
        </Button>
        <h2 className="text-2xl font-bold tracking-tight">تعديل بيانات المشترك</h2>
      </div>

      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle>بيانات {subscriber?.name}</CardTitle>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" dir="rtl">
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>البريد الإلكتروني (Netflix)</FormLabel>
                    <FormControl>
                      <Input placeholder="user@example.com" {...field} className="bg-background border-input" dir="ltr" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={form.control}
                name="profileName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>اسم الملف الشخصي <span className="text-muted-foreground text-xs font-normal">(اختياري)</span></FormLabel>
                    <FormControl>
                      <Input placeholder="Profile 1 — اتركه فارغاً إذا اشترى حساباً كاملاً" {...field} value={field.value ?? ""} className="bg-background border-input" />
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
                    <FormLabel>تاريخ الانتهاء</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} className="bg-background border-input w-full" dir="ltr" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={form.control}
                name="netflixAccountId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>حساب Netflix</FormLabel>
                    <FormControl>
                      <select 
                        className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        value={field.value || ""}
                        dir="ltr"
                        onChange={(e) => {
                          const val = e.target.value;
                          const accId = val ? Number(val) : null;
                          field.onChange(accId);
                          
                          if (accId && netflixAccounts) {
                            const acc = netflixAccounts.find(a => a.id === accId);
                            if (acc) {
                              form.setValue("supplierId", acc.supplierId);
                              form.setValue("email", acc.email);
                            }
                          }
                        }}
                      >
                        <option value="">بدون حساب</option>
                        {netflixAccounts?.map(acc => (
                          <option key={acc.id} value={acc.id}>
                            {acc.email}
                          </option>
                        ))}
                      </select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="supplierId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>المورد</FormLabel>
                    <FormControl>
                      <select 
                        className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        value={field.value || ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          field.onChange(val ? Number(val) : null);
                        }}
                      >
                        <option value="">بدون مورد</option>
                        {suppliers?.map(supplier => (
                          <option key={supplier.id} value={supplier.id}>
                            {supplier.name}
                          </option>
                        ))}
                      </select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex justify-end gap-4 pt-4">
                <Button type="button" variant="outline" onClick={() => setLocation("/subscribers")}>
                  إلغاء
                </Button>
                <Button type="submit" disabled={updateMutation.isPending} className="bg-primary text-primary-foreground hover:bg-primary/90">
                  {updateMutation.isPending ? "جاري الحفظ..." : "حفظ التغييرات"}
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
