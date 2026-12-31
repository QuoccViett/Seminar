import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Button, Form } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import { MASKED_VALUE, SensitiveInput, SensitiveText } from "../../../components/common/SensitiveField";

afterEach(cleanup);

test("SensitiveText ẩn mặc định bằng dấu *** và bật/tắt bằng biểu tượng con mắt", () => {
  const { rerender } = render(<SensitiveText value="nguoidung@example.com" label="email" />);
  expect(screen.getByText(MASKED_VALUE)).toBeInTheDocument();
  expect(screen.queryByText("nguoidung@example.com")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Hiện email" }));
  expect(screen.getByText("nguoidung@example.com")).toBeInTheDocument();
  expect(screen.queryByText(MASKED_VALUE)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Ẩn email" }));
  expect(screen.getByText(MASKED_VALUE)).toBeInTheDocument();
  expect(screen.queryByText("nguoidung@example.com")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Hiện email" }));
  expect(screen.getByText("nguoidung@example.com")).toBeInTheDocument();
  rerender(<SensitiveText value="khac@example.com" label="email" />);
  expect(screen.getByText(MASKED_VALUE)).toBeInTheDocument();
  expect(screen.queryByText("khac@example.com")).toBeNull();
});

test("SensitiveText hiển thị giá trị mặc định khi rỗng và không có nút con mắt", () => {
  render(<SensitiveText value="" label="số điện thoại" empty="—" />);
  expect(screen.getByText("—")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

test("SensitiveInput ẩn giá trị có sẵn, giữ nguyên khi lưu và cho sửa sau khi nhấn con mắt", async () => {
  const onFinish = vi.fn();
  render(
    <Form initialValues={{ email: "coso01@catp.vn", phone: "" }} onFinish={onFinish}>
      <Form.Item name="email" label="Email">
        <SensitiveInput label="email" resetKey="u1" />
      </Form.Item>
      <Form.Item name="phone" label="Số điện thoại">
        <SensitiveInput label="số điện thoại" resetKey="u1" />
      </Form.Item>
      <Button htmlType="submit">Lưu</Button>
    </Form>,
  );

  const emailInput = screen.getByLabelText("Email");
  const phoneInput = screen.getByLabelText("Số điện thoại");
  expect(emailInput).toHaveValue(MASKED_VALUE);
  expect(emailInput).toHaveAttribute("readonly");
  expect(phoneInput).toHaveValue("");
  expect(phoneInput).not.toHaveAttribute("readonly");

  // Nhập số điện thoại mới vào ô trống không bị ẩn giữa chừng
  fireEvent.change(phoneInput, { target: { value: "0901234567" } });
  expect(phoneInput).toHaveValue("0901234567");

  // Lưu mà không mở xem email vẫn gửi giá trị thật thay vì ******
  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  await waitFor(() => expect(onFinish).toHaveBeenCalledWith({ email: "coso01@catp.vn", phone: "0901234567" }));

  // Bấm con mắt để xem và chỉnh sửa email
  fireEvent.click(screen.getByRole("button", { name: "Hiện email" }));
  expect(emailInput).toHaveValue("coso01@catp.vn");
  expect(emailInput).not.toHaveAttribute("readonly");
  fireEvent.change(emailInput, { target: { value: "moi@catp.vn" } });
  fireEvent.click(screen.getByRole("button", { name: "Ẩn email" }));
  expect(emailInput).toHaveValue(MASKED_VALUE);

  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  await waitFor(() => expect(onFinish).toHaveBeenLastCalledWith({ email: "moi@catp.vn", phone: "0901234567" }));
});
