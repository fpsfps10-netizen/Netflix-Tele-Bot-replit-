import { useEffect } from "react";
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
import { ArrowRight } from "lucide-react";

const formSchema = z.object({
  name: z.string().min(1, "اسم المورد مطلوب"),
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

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "", telegramId: null, notes: "" },
  });

  useEffect(() => {
    if (isEdit && supplier) {
      form.reset({
        name: supplier.name,
        telegramId: supplier.telegramId ?? null,
        notes: supplier.notes ?? "",
      });
    }
  }, [supplier, form, isEdit]);

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    const payload = { ...values, telegramId: values.telegramId || null, notes: values.notes ?? "" };
    if (isEdit) {
      updateMutation.mutate({ id: id!, data: payload }, {
        onSuccess: () => {
          toast({ title: "تم التحديث", description: "تم تحديث بيانات المورد بنجاح." });
          setLocation(`/suppliers/${id}`);
        },
        onError: () => toast({ title: "خطأ", description: "حدث خطأ أثناء التحديث.", variant: "destructive" }),
      });
    } else {
      createMutation.mutate(payload, {
        onSuccess: (created) => {
          toast({ title: "تمت الإضافة", description: "تمت إضافة المورد بنجاح." });
          setLocation(`/suppliers/${created.id}`);
        },
        onError: () => toast({ title: "خطأ", description: "حدث خطأ أثناء الإضافة.", variant: "destructive" }),
      });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const backPath = isEdit ? `/suppliers/${id}` : "/suppliers";

  if (isEdit && isLoading) {
    return (
      <div className="max-w-xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48 bg-muted" />
        <Card className="bg-card"><CardContent className="space-y-4 pt-6">
          <Skeleton className="h-10 w-full bg-muted" />
          <Skeleton className="h-10 w-full bg-muted" />
          <Skeleton className="h-24 w-full bg-muted" />
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => setLocation(backPath)} className="hover:bg-muted">
          <ArrowRight className="h-4 w-4" />
        </Button>
        <h2 className="text-2xl font-bold tracking-tight">
          {isEdit ? "تعديل بيانات المورد" : "إضافة مورد جديد"}
        </h2>
      </div>

      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle>{isEdit ? `بيانات ${supplier?.name}` : "معلومات المورد"}</CardTitle>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" dir="rtl">
              <FormField control={form.control} name="name" render={({ field }) => (
                <FormItem>
                  <FormLabel>اسم المورد</FormLabel>
                  <FormControl>
                    <Input placeholder="اسم المورد" {...field} className="bg-background border-input" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />

              <FormField control={form.control} name="telegramId" render={({ field }) => (
                <FormItem>
                  <FormLabel>معرّف تيليغرام (اختياري)</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      placeholder="مثال: 123456789"
                      {...field}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}
                      className="bg-background border-input"
                      dir="ltr"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />

              <FormField control={form.control} name="notes" render={({ field }) => (
                <FormItem>
                  <FormLabel>ملاحظات (اختياري)</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="أضف أي ملاحظات..."
                      {...field}
                      value={field.value ?? ""}
                      className="bg-background border-input resize-none"
                      rows={3}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />

              <div className="flex justify-end gap-4 pt-2">
                <Button type="button" variant="outline" onClick={() => setLocation(backPath)}>إلغاء</Button>
                <Button type="submit" disabled={isPending} className="bg-primary text-primary-foreground hover:bg-primary/90">
                  {isPending ? "جاري الحفظ..." : "حفظ"}
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
