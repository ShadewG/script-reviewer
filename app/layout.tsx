import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/lib/theme";
import { ChangelogProvider } from "@/lib/changelog";
import { UserProvider } from "@/lib/user";

export const metadata: Metadata = {
  title: "SCRIPT SHIELD",
  description: "True Crime Script Review Pipeline",
};

// Static string literal — no user input, safe for inline script.
// Reads localStorage theme preference before hydration to prevent flash-of-wrong-theme.
const themeInitScript = `(function(){try{var t=localStorage.getItem("script-shield-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <UserProvider>
          <ThemeProvider>
            <ChangelogProvider>{children}</ChangelogProvider>
          </ThemeProvider>
        </UserProvider>
      <script async id="insanity-workspace" src="https://portal.insanity.team/workspace/shell.js?v=1" data-app="script-reviewer"></script>
</body>
    </html>
  );
}
