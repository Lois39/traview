/**
 * Permission catalogue. Roles are per-agency and hold a list of these keys.
 * Owners can create custom roles from this catalogue.
 */
export const PERMISSIONS = {
  'dashboard.view': 'View the Control Centre',
  'customers.view': 'View customers',
  'customers.manage': 'Create and edit customers',
  'enquiries.view': 'View enquiries',
  'enquiries.manage': 'Create and manage enquiries',
  'quotations.view': 'View quotations',
  'quotations.manage': 'Create, send and convert quotations',
  'bookings.view': 'View bookings assigned to or created by me',
  'bookings.view_all': 'View all agency bookings',
  'bookings.manage': 'Create and update bookings',
  'bookings.cancel': 'Cancel bookings',
  'bookings.close': 'Financially close bookings',
  'bookings.close_override': 'Override closure requirements (reason recorded)',
  'tours.manage': 'Manage tour packages',
  'finance.view': 'View financial figures, invoices and payments',
  'finance.manage': 'Create invoices, record payments, costs and expenses',
  'finance.approve': 'Approve refunds, reversals and credit notes',
  'suppliers.manage': 'Manage suppliers',
  'documents.view': 'View and download documents',
  'documents.manage': 'Upload, replace and delete documents',
  'communications.send': 'Send customer emails and SMS',
  'tasks.manage': 'Create and update tasks',
  'tasks.view_all': 'View all employees\' tasks',
  'issues.manage': 'Assign and resolve Control Centre issues',
  'team.view': 'View team and workload',
  'team.manage': 'Invite employees, change roles and permissions',
  'reports.view': 'View operational reports',
  'reports.financial': 'View financial reports',
  'settings.manage': 'Manage agency settings and templates',
  'billing.manage': 'Manage the agency subscription',
  'audit.view': 'View the audit trail',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const PERMISSION_GROUPS: { label: string; permissions: Permission[] }[] = [
  { label: 'Control Centre', permissions: ['dashboard.view', 'issues.manage'] },
  { label: 'Customers & Sales', permissions: ['customers.view', 'customers.manage', 'enquiries.view', 'enquiries.manage', 'quotations.view', 'quotations.manage'] },
  { label: 'Bookings', permissions: ['bookings.view', 'bookings.view_all', 'bookings.manage', 'bookings.cancel', 'bookings.close', 'bookings.close_override', 'tours.manage'] },
  { label: 'Finance', permissions: ['finance.view', 'finance.manage', 'finance.approve', 'suppliers.manage'] },
  { label: 'Documents & Communication', permissions: ['documents.view', 'documents.manage', 'communications.send'] },
  { label: 'Work', permissions: ['tasks.manage', 'tasks.view_all'] },
  { label: 'Administration', permissions: ['team.view', 'team.manage', 'reports.view', 'reports.financial', 'settings.manage', 'billing.manage', 'audit.view'] },
];

const without = (...exclude: Permission[]) => ALL_PERMISSIONS.filter((p) => !exclude.includes(p));

export const SYSTEM_ROLES: { key: string; name: string; description: string; permissions: Permission[] }[] = [
  { key: 'owner', name: 'Agency Owner', description: 'Full control of the agency account', permissions: ALL_PERMISSIONS },
  {
    key: 'manager',
    name: 'Agency Manager',
    description: 'Supervises daily operations, assigns work and approves actions',
    permissions: without('billing.manage', 'settings.manage', 'team.manage'),
  },
  {
    key: 'operations',
    name: 'Operations Staff',
    description: 'Handles customers, enquiries, bookings, documents and tasks',
    permissions: [
      'dashboard.view', 'customers.view', 'customers.manage', 'enquiries.view', 'enquiries.manage',
      'quotations.view', 'quotations.manage', 'bookings.view', 'bookings.manage', 'documents.view',
      'documents.manage', 'communications.send', 'tasks.manage', 'issues.manage', 'team.view', 'reports.view',
    ],
  },
  {
    key: 'finance',
    name: 'Finance Staff',
    description: 'Invoices, payments, expenses, suppliers, refunds and financial reports',
    permissions: [
      'dashboard.view', 'customers.view', 'enquiries.view', 'quotations.view', 'bookings.view', 'bookings.view_all',
      'bookings.close', 'finance.view', 'finance.manage', 'finance.approve', 'suppliers.manage', 'documents.view',
      'documents.manage', 'communications.send', 'tasks.manage', 'issues.manage', 'reports.view', 'reports.financial',
    ],
  },
];
