import { redirect } from "next/navigation";
import { AppFrame } from "@/components/sinc/Frames";
import { getSessionUser } from "@/lib/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await getSessionUser())) redirect("/login");
  return <AppFrame>{children}</AppFrame>;
}
