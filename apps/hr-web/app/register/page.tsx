import type { Metadata } from "next";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Ro'yxatdan o'tish — HRlodex" };

export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
