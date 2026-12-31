import { redirect } from "next/navigation";
import { loginAction } from "@/app/actions";
import { AuthForm } from "@/components/sinc/AuthForm";
import { getSessionUser } from "@/lib/auth";
import { returnPath } from "@/lib/return-path";

/** `?next=` is where to go afterwards, such as a shared playlist. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = returnPath((await searchParams).next);
  if (await getSessionUser()) redirect(next ?? "/dashboard");
  return (
    <AuthForm
      title="Log in"
      action={loginAction}
      submit="Log in"
      busy="Logging in"
      other={{ href: "/signup", label: "Create account" }}
      next={next}
    />
  );
}
