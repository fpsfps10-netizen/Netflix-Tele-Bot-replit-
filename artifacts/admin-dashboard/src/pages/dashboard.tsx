import { useSubscribers } from "@/hooks/use-subscribers";
import { computeDashboardStats, getExpiryStatus } from "@/lib/date-utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Users, AlertTriangle, CalendarDays, Clock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "wouter";

export default function Dashboard() {
  const { data: subscribers, isLoading } = useSubscribers();
  const stats = computeDashboardStats(subscribers);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h2 className="text-2xl font-bold tracking-tight">نظرة عامة</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-32 w-full rounded-xl bg-card" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold tracking-tight">نظرة عامة</h2>
      
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="bg-card border-border">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">إجمالي المشتركين</CardTitle>
            <Users className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.total}</div>
          </CardContent>
        </Card>
        
        <Card className="bg-card border-border">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-destructive">ينتهي اليوم</CardTitle>
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">{stats.expiringToday}</div>
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-amber-500">ينتهي هذا الأسبوع</CardTitle>
            <Clock className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-500">{stats.expiringThisWeek}</div>
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">ينتهي هذا الشهر</CardTitle>
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.expiringThisMonth}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
        <Card className="col-span-4 bg-card border-border">
          <CardHeader>
            <CardTitle>أحدث المشتركين</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {stats.recentlyAdded.map(sub => {
                const { daysRemaining, color } = getExpiryStatus(sub.expiryDate);
                return (
                  <div key={sub.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <div className="space-y-1">
                      <p className="text-sm font-medium leading-none">{sub.name}</p>
                      <p className="text-sm text-muted-foreground">{sub.profileName}</p>
                    </div>
                    <div className={`text-sm font-bold ${color}`}>
                      {daysRemaining === null ? "غير مفعّل" : daysRemaining < 0 ? "منتهي" : `متبقي ${daysRemaining} يوم`}
                    </div>
                  </div>
                );
              })}
              {stats.recentlyAdded.length === 0 && (
                <div className="text-center text-muted-foreground py-4">لا يوجد مشتركون بعد</div>
              )}
            </div>
            <div className="mt-4">
               <Link href="/subscribers" className="text-sm text-primary hover:underline">عرض كل المشتركين &larr;</Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
