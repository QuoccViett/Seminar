import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { authService } from "../../../services/authService";
import { userService } from "../../../services/userService";
import { clearSession, setSession } from "../../../services/session";
import VneidLinkPage from "../../../pages/auth/VneidLinkPage";

afterEach(() => { cleanup(); clearSession(); vi.restoreAllMocks(); });

test("liên kết VNeID cá nhân lần đầu thành công và chuyển sang bước bật 2FA", async () => {
  setSession({ accessToken: "access-onboarding", refreshToken: "refresh-onboarding" });
  vi.spyOn(authService, "getMe")
    .mockResolvedValueOnce({
      id: "u1",
      role: "UNIT",
      username: "coso01",
      mustChangePassword: false,
      vneidAvailable: true,
      vneidRequired: true,
      vneidLinkRequired: true,
      vneidSubject: null,
      mfaRequired: true,
      mfaEnrollmentRequired: true,
    })
    .mockResolvedValueOnce({
      id: "u1",
      role: "UNIT",
      username: "coso01",
      mustChangePassword: false,
      vneidAvailable: true,
      vneidRequired: true,
      vneidLinkRequired: false,
      vneidSubject: "vneid-demo-07",
      vneidCitizenId: "079201000007",
      vneidFullName: "Huỳnh Tấn Phát",
      vneidLevel: 2,
      mfaRequired: true,
      mfaEnrollmentRequired: true,
    });
  vi.spyOn(authService, "getVneidConfig").mockResolvedValue({
    enabled: true,
    mode: "mock",
    demoAccounts: [
      { subject: "vneid-demo-07", citizenId: "079201000007", fullName: "Huỳnh Tấn Phát", dateOfBirth: "1995-05-14", level: 2, linked: false },
    ],
  });
  const link = vi.spyOn(userService, "linkVneid").mockResolvedValue({
    id: "u1",
    vneidSubject: "vneid-demo-07",
    vneidCitizenId: "079201000007",
    vneidFullName: "Huỳnh Tấn Phát",
    vneidLevel: 2,
  });

  render(
    <MemoryRouter initialEntries={["/vneid-link"]}>
      <AuthProvider>
        <Routes>
          <Route path="/vneid-link" element={<VneidLinkPage />} />
          <Route path="/security" element={<span>Bước 3: Thiết lập 2FA</span>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );

  expect(await screen.findByText("Huỳnh Tấn Phát")).toBeInTheDocument();
  expect(screen.queryByText("079201000007")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Xác nhận liên kết VNeID/u }));
  expect(await screen.findByText("Bước 3: Thiết lập 2FA")).toBeInTheDocument();
  expect(link).toHaveBeenCalledWith("u1", "vneid-demo-07");
});
