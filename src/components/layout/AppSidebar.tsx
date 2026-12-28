import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import {
  Building2,
  FileText,
  Receipt,
  Package,
  DollarSign,
  Truck,
  BarChart3,
  Settings,
  ChevronDown,
  ChevronRight,
  Home,
  Users,
  FileCheck,
  CreditCard,
  FileSpreadsheet,
  ShoppingCart,
  RotateCcw,
  Shield,
  LogOut
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import type { Capability } from '@/utils/permissions';
import { BiolegendLogo } from '@/components/ui/biolegend-logo';
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarFooter,
} from '@/components/ui/sidebar';

interface SidebarItem {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  adminOnly?: boolean;
  capability?: Capability;
  children?: SidebarItem[];
}

const sidebarItems: SidebarItem[] = [
  {
    title: 'Dashboard',
    icon: Home,
    href: '/'
  },
  {
    title: 'Sales',
    icon: Receipt,
    children: [
      { title: 'Quotations', icon: FileText, href: '/quotations', capability: 'quotations' },
      { title: 'Invoices', icon: Receipt, href: '/invoices', capability: 'invoices' },
      { title: 'Receipts', icon: Receipt, href: '/receipts', capability: 'payments' },
      { title: 'Proforma Invoices', icon: FileCheck, href: '/proforma', capability: 'proforma' },
      { title: 'Credit Notes', icon: RotateCcw, href: '/credit-notes', capability: 'creditNotes' }
    ]
  },
  {
    title: 'Payments',
    icon: DollarSign,
    children: [
      { title: 'Payments', icon: DollarSign, href: '/payments', capability: 'payments' },
      { title: 'Remittance Advice', icon: CreditCard, href: '/remittance', capability: 'payments' }
    ]
  },
  {
    title: 'Expenses',
    icon: DollarSign,
    href: '/expenses',
    capability: 'expensesRead'
  },
  {
    title: 'Inventory',
    icon: Package,
    href: '/inventory',
    capability: 'inventory'
  },
  {
    title: 'Delivery Notes',
    icon: Truck,
    href: '/delivery-notes',
    capability: 'deliveryNotes'
  },
  {
    title: 'Customers',
    icon: Users,
    href: '/customers',
    capability: 'customers'
  },
  {
    title: 'Purchase Orders',
    icon: ShoppingCart,
    href: '/lpos',
    capability: 'lpos'
  },
  {
    title: 'Reports',
    icon: BarChart3,
    children: [
      { title: 'Sales Reports', icon: BarChart3, href: '/reports/sales', capability: 'reports' },
      { title: 'Inventory Reports', icon: Package, href: '/reports/inventory', capability: 'reports' },
      { title: 'Customer Statements', icon: FileSpreadsheet, href: '/reports/statements', capability: 'reports' },
      { title: 'Profit & Loss', icon: FileSpreadsheet, href: '/reports/profit-loss', capability: 'reports' }
    ]
  },
  {
    title: 'Settings',
    icon: Settings,
    children: [
      { title: 'Company Settings', icon: Building2, href: '/settings/company' },
      { title: 'User Management', icon: Users, href: '/settings/users' },
      { title: 'Roles Management', icon: Shield, href: '/settings/roles', adminOnly: true },
      { title: 'Accounting Periods', icon: FileSpreadsheet, href: '/settings/accounting-periods', capability: 'accountingPeriods' },
      { title: 'Loyalty Points', icon: CreditCard, href: '/settings/loyalty' },
      { title: 'Database Setup', icon: Package, href: '/database-setup' },
      { title: 'USD Data Migration', icon: Package, href: '/migrate/legacy-usd' }
    ]
  }
];

export function AppSidebar() {
  const location = useLocation();
  const { isAdmin, signOut } = useAuth();
  const { can } = usePermissions();
  const [expandedItems, setExpandedItems] = useState<string[]>(['Settings']);

  useEffect(() => {
    if (location.pathname.startsWith('/settings')) {
      setExpandedItems(prev => prev.includes('Settings') ? prev : [...prev, 'Settings']);
    }
    if (location.pathname.startsWith('/reports')) {
      setExpandedItems(prev => prev.includes('Reports') ? prev : [...prev, 'Reports']);
    }
  }, [location.pathname]);

  const toggleExpanded = (title: string) => {
    setExpandedItems(prev => 
      prev.includes(title) 
        ? prev.filter(item => item !== title)
        : [...prev, title]
    );
  };

  const isItemActive = (href?: string) => {
    if (!href) return false;
    return location.pathname === href;
  };

  const isParentActive = (children?: SidebarItem[]) => {
    if (!children) return false;
    return children.some(child => isItemActive(child.href));
  };

  const renderSidebarItem = (item: SidebarItem) => {
    const visibleChildren = item.children?.filter(child =>
      (!child.adminOnly || isAdmin) && (!child.capability || can(child.capability))
    );
    if (item.adminOnly && !isAdmin) return null;
    if (item.capability && !can(item.capability)) return null;
    const hasChildren = Boolean(visibleChildren?.length);
    const isExpanded = expandedItems.includes(item.title);
    const isActive = isItemActive(item.href);
    const isChildActive = isParentActive(item.children);

    if (hasChildren) {
      return (
        <div key={item.title} className="space-y-1">
          <button
            onClick={() => toggleExpanded(item.title)}
            className={cn(
              "w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg transition-smooth hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              (isChildActive || isExpanded) 
                ? "bg-sidebar-accent text-sidebar-accent-foreground" 
                : "text-sidebar-foreground"
            )}
          >
            <div className="flex items-center space-x-3">
              <item.icon className="h-5 w-5" />
              <span>{item.title}</span>
            </div>
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
          
          {isExpanded && (
            <div className="pl-4 space-y-1">
              {visibleChildren?.map(child => (
                <Link
                  key={child.title}
                  to={child.href!}
                  className={cn(
                    "flex items-center space-x-3 px-3 py-2 text-sm rounded-lg transition-smooth hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    isItemActive(child.href)
                      ? "bg-sidebar-primary text-sidebar-primary-foreground"
                      : "text-sidebar-foreground"
                  )}
                >
                  <child.icon className="h-4 w-4" />
                  <span>{child.title}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      );
    }

    return (
      <Link
        key={item.title}
        to={item.href!}
        className={cn(
          "flex items-center space-x-3 px-3 py-2 text-sm font-medium rounded-lg transition-smooth hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          isActive
            ? "bg-sidebar-primary text-sidebar-primary-foreground"
            : "text-sidebar-foreground"
        )}
      >
        <item.icon className="h-5 w-5" />
        <span>{item.title}</span>
      </Link>
    );
  };

  return (
    <Sidebar>
      <SidebarHeader className="flex items-center border-b border-sidebar-border px-6 py-4">
        <BiolegendLogo size="lg" pixelSize={120} showText={false} className="text-sidebar-foreground" />
      </SidebarHeader>

      <SidebarContent className="flex-1 space-y-2 p-4 custom-scrollbar overflow-y-auto">
        {sidebarItems.map(renderSidebarItem)}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-4">
        <div className="space-y-2">
          <div className="flex items-center space-x-3 px-3 py-2 text-sm text-sidebar-foreground">
            <Building2 className="h-4 w-4 text-sidebar-primary" />
            <div>
              <div className="font-medium">Biolegend Scientific Ltd</div>
              <div className="text-xs text-sidebar-foreground/60">Scientific Equipment & Supplies</div>
            </div>
          </div>
          <button
            onClick={signOut}
            className="w-full flex items-center space-x-3 px-3 py-2 text-sm font-medium rounded-lg transition-smooth text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
