import { BrowserRouter } from "react-router-dom";
import { AppProviders } from "./providers/app-providers";
import { AppRoutes } from "./router";

export function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  );
}
