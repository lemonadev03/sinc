import { redirect } from "next/navigation";
import { signupAction } from "@/app/actions";
import { AuthForm } from "@/components/sinc/AuthForm";
import { getSessionUser } from "@/lib/auth";
import { returnPath } from "@/lib/return-path";

/** `?next=` is where to go afterwards, such as a shared playlist. */
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = returnPath((await searchParams).next);
  if (await getSessionUser()) redirect(next ?? "/dashboard");
  return (
    <AuthForm
      title="Create account"
      action={signupAction}
      submit="Create account"
      busy="Creating account"
      other={{ href: "/login", label: "Log in" }}
      passwordHint="At least 8 characters"
      isNew
      next={next}
    />
  );
}
