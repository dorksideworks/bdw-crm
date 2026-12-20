import { redirect } from "next/navigation";
import { isSignedIn } from "@/lib/auth";
import { LoginForm } from "@/components/login-form";

export default async function LoginPage() {
  if (await isSignedIn()) redirect("/");
  return (
    <main className="login">
      <div className="login-box">
        <p className="brand">Bodywise <span>CRM</span></p>
        <h1>Sign in</h1>
        <LoginForm />
      </div>
    </main>
  );
}
