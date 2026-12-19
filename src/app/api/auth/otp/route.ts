import { jsonNoStore } from "@/lib/server/http";

export async function POST() {
  return jsonNoStore(
    {
      error:
        "One-Time Email OTP sign-in has been removed. Sign in using your email address and password.",
    },
    403
  );
}
