/**
 * Employees and Argus BI users are the same people. The employee directory shows one list: every employee, with their
 * sign-in (role, access, Job Description) when they have one, and the sign-ins that have no employee entry yet.
 * The Users page keeps its forms and checks; it hands them to the directory through this link.
 */
export interface PeopleUser {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  status: string;
  mobile?: string | null;
  company_name?: string;
}

/** Name and mobile already kept in the employee entry: the sign-in form takes them from there instead of asking again. */
export interface FromEmployee { full_name: string; mobile: string; email: string }

export interface PeopleLink {
  users: PeopleUser[];
  loading: boolean;
  roleLabel: (u: PeopleUser) => string;
  jdTitle: (u: PeopleUser) => string | null;
  canEdit: (u: PeopleUser) => boolean;
  /** Give a sign-in: to an employee (their details filled in) or to someone new. */
  create: (from?: FromEmployee) => void;
  edit: (u: PeopleUser, from?: FromEmployee) => void;
  view: (u: PeopleUser) => void;
  jd: (u: PeopleUser) => void;
  access: (u: PeopleUser) => void;
  remove: (u: PeopleUser) => void;
  /** Retail Store roles, when the company uses the Retail Store. */
  retailRoles: (() => void) | null;
}

/** The sign-in of an employee: the same login id, else the same e-mail. */
export function loginOf(users: PeopleUser[], emp: { user_id?: string | null; email?: string | null }): PeopleUser | undefined {
  const mail = (emp.email || '').trim().toLowerCase();
  return users.find((u) => (emp.user_id && u.id === emp.user_id) || (mail && u.email.trim().toLowerCase() === mail));
}
