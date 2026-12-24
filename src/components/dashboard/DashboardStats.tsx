import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TrendingUp, TrendingDown, DollarSign, FileText, Package, Users, AlertTriangle, CheckCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDashboardStats, useCompanies } from '@/hooks/useDatabase';
import { useCurrency } from '@/contexts/CurrencyContext';
import { usePermissions } from '@/hooks/usePermissions';
import type { Capability } from '@/utils/permissions';

interface StatCardProps {
  title: string;
  value: string;
  change?: string;
  changeType?: 'increase' | 'decrease' | 'neutral';
  icon: React.ComponentType<{ className?: string }>;
  alert?: boolean;
}

function StatCard({ title, value, change, changeType, icon: Icon, alert }: StatCardProps) {
  return (
    <Card className={cn(
      "shadow-card hover:shadow-dropdown transition-smooth",
      alert && "border-l-4 border-l-warning"
    )}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
        <Icon className={cn(
          "h-4 w-4",
          alert ? "text-warning" : "text-muted-foreground"
        )} />
      </CardHeader>
      <CardContent>
        <div className="text-sm sm:text-base md:text-base lg:text-lg font-bold text-foreground">{value}</div>
        {change && (
          <div className="flex items-center text-xs text-muted-foreground mt-1">
            {changeType === 'increase' && (
              <TrendingUp className="mr-1 h-3 w-3 text-success" />
            )}
            {changeType === 'decrease' && (
              <TrendingDown className="mr-1 h-3 w-3 text-destructive" />
            )}
            <span className={cn(
              changeType === 'increase' && 'text-success',
              changeType === 'decrease' && 'text-destructive'
            )}>
              {change}
            </span>
            <span className="ml-1">from last month</span>
          </div>
        )}
        {alert && (
          <div className="flex items-center text-xs text-warning mt-1">
            <AlertTriangle className="mr-1 h-3 w-3" />
            <span>Requires attention</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function DashboardStats() {
  const { data: companies } = useCompanies();
  const currentCompany = companies?.[0];
  const { data: stats, isLoading } = useDashboardStats(currentCompany?.id);
  const { format } = useCurrency();
  const { can } = usePermissions();

  if (isLoading) {
    const visibleSkeletons = (['invoices', 'invoices', 'customers', 'inventory'] as Capability[]).filter((cap) => can(cap));
    if (visibleSkeletons.length === 0) return null;
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {visibleSkeletons.map((_, i) => (
          <Card key={i} className="shadow-card">
            <CardHeader className="space-y-0 pb-2">
              <div className="h-4 bg-muted rounded animate-pulse"></div>
            </CardHeader>
            <CardContent>
              <div className="h-8 bg-muted rounded animate-pulse mb-2"></div>
              <div className="h-3 bg-muted rounded animate-pulse w-2/3"></div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const formatCurrency = (amount: number) => format(amount);

  const dashboardStats: (StatCardProps & { capability: Capability })[] = [
    {
      title: 'Total Revenue',
      value: formatCurrency(stats?.totalRevenue || 0),
      change: '+12.3%',
      changeType: 'increase' as const,
      icon: DollarSign,
      capability: 'invoices',
    },
    {
      title: 'Total Invoices',
      value: (stats?.totalInvoices || 0).toString(),
      change: '+8.1%',
      changeType: 'increase' as const,
      icon: FileText,
      capability: 'invoices',
    },
    {
      title: 'Active Customers',
      value: (stats?.customerCount || 0).toString(),
      change: '+5.2%',
      changeType: 'increase' as const,
      icon: Users,
      capability: 'customers',
    },
    {
      title: 'Products in Stock',
      value: (stats?.productCount || 0).toString(),
      change: (stats?.lowStockProducts || 0) > 0 ? `${stats?.lowStockProducts} low stock` : 'All stocked well',
      alert: (stats?.lowStockProducts || 0) > 0,
      icon: Package,
      capability: 'inventory',
    }
  ];

  // Additional stats row
  const secondaryStats: (StatCardProps & { capability: Capability })[] = [
    {
      title: 'Total Payments Received',
      value: formatCurrency(stats?.totalPayments || 0),
      icon: CheckCircle,
      capability: 'payments',
    },
    {
      title: 'Outstanding Invoices',
      value: (stats?.pendingInvoices || 0).toString(),
      alert: (stats?.pendingInvoices || 0) > 0,
      icon: AlertTriangle,
      capability: 'invoices',
    },
    {
      title: 'Outstanding Amount',
      value: formatCurrency((stats?.totalRevenue || 0) - (stats?.totalPayments || 0)),
      alert: ((stats?.totalRevenue || 0) - (stats?.totalPayments || 0)) > 0,
      icon: DollarSign,
      capability: 'invoices',
    },
    {
      title: 'Low Stock Alerts',
      value: (stats?.lowStockProducts || 0).toString(),
      alert: (stats?.lowStockProducts || 0) > 0,
      icon: Package,
      capability: 'inventory',
    }
  ];

  const visiblePrimary = dashboardStats.filter((stat) => can(stat.capability));
  const visibleSecondary = secondaryStats.filter((stat) => can(stat.capability));

  if (visiblePrimary.length === 0 && visibleSecondary.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Primary Stats */}
      {visiblePrimary.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {visiblePrimary.map(({ capability, ...stat }) => (
            <StatCard key={stat.title} {...stat} />
          ))}
        </div>
      )}
      
      {/* Secondary Stats */}
      {visibleSecondary.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {visibleSecondary.map(({ capability, ...stat }) => (
            <StatCard key={stat.title} {...stat} />
          ))}
        </div>
      )}
    </div>
  );
}
