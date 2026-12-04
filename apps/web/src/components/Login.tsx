import { IconChevronDown, IconCode, IconHelpCircle, IconKey, IconLogout, IconRefresh } from "@tabler/icons-react";
import { Alert, App, Dropdown, Form, Input, type MenuProps, Modal } from "antd";
import { useEffect, useState } from "react";
import { Button } from "../access";
import { post } from "../api";
import type { UserIdentity } from "../types";
import "./Login.css";

const RELEASE_SOURCE_URL = "https://github.com/honestTai/geo-console/releases/tag/v0.1.0";

type LoginFormValues = { email: string; password: string };

export function Login({ error, onLogin }: { error: string | null; onLogin(user: UserIdentity): void }) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(error);
	useEffect(() => {
		setMessage(error);
	}, [error]);
	async function submit(values: LoginFormValues) {
		setBusy(true);
		setMessage(null);
		try {
			const result = await post<{ user: UserIdentity }>("/api/auth/login", {
				email: values.email,
				password: values.password,
			});
			onLogin(result.user);
		} catch (reason) {
			setMessage(reason instanceof Error ? reason.message : "登录失败");
		} finally {
			setBusy(false);
		}
	}
	return (
		<main className="login-page">
			<Form<LoginFormValues>
				name="account-login"
				layout="vertical"
				className="login-panel"
				onFinish={submit}
				requiredMark={false}
			>
				<div className="brand">
					<span className="brand-mark">Z</span>
					<div>
						<strong>ZZ Geo</strong>
						<small>GEO 监测与多 Agent 工作台</small>
					</div>
				</div>
				<div>
					<h1>登录工作台</h1>
					<p>模型密钥、客户证据与交付报告按角色及客户访问范围隔离保护。</p>
				</div>
				<Form.Item
					name="email"
					label="邮箱"
					rules={[
						{ required: true, message: "请输入邮箱" },
						{ type: "email", message: "邮箱格式不正确" },
					]}
				>
					<Input autoComplete="username" />
				</Form.Item>
				<Form.Item name="password" label="密码" rules={[{ required: true, message: "请输入密码" }]}>
					<Input.Password autoComplete="current-password" />
				</Form.Item>
				{message && <Alert type="error" title={message} showIcon />}
				<Button htmlType="submit" busy={busy} block>
					登录
				</Button>
				<Button variant="link" icon={<IconHelpCircle size={16} />} href="/help/" target="_blank" block>
					查看操作手册
				</Button>
				<Button
					variant="link"
					icon={<IconCode size={16} />}
					href={RELEASE_SOURCE_URL}
					target="_blank"
					rel="noopener noreferrer"
					block
				>
					获取本版本源码（AGPL-3.0）
				</Button>
			</Form>
		</main>
	);
}

export function AccountControl({ user, onLogout }: { user: UserIdentity; onLogout(): Promise<void> }) {
	const { message } = App.useApp();
	const [passwordOpen, setPasswordOpen] = useState(false);
	const [updating, setUpdating] = useState(false);
	const [updateLabel, setUpdateLabel] = useState("检查桌面端更新");
	const isDesktop = typeof navigator !== "undefined" && navigator.userAgent.includes("ZZGeoDesktop/");
	const roleText = user.isSuperAdmin ? "系统超管" : user.roles.map((role) => role.name).join("、") || "未分配角色";
	const avatarLetter = (user.displayName.trim()[0] ?? "Z").toUpperCase();

	async function checkDesktopUpdate() {
		if (updating) return;
		setUpdating(true);
		try {
			const [{ check }, { relaunch }] = await Promise.all([
				import("@tauri-apps/plugin-updater"),
				import("@tauri-apps/plugin-process"),
			]);
			const next = await check({ timeout: 30_000 });
			if (!next) {
				setUpdateLabel("已是最新版本");
				message.info("当前桌面端已是最新版本");
				return;
			}
			setUpdateLabel(`正在更新至 ${next.version}`);
			await next.downloadAndInstall();
			await relaunch();
		} catch {
			setUpdateLabel("更新检查失败");
			message.error("桌面端更新检查失败");
		} finally {
			setUpdating(false);
		}
	}

	const items: MenuProps["items"] = [
		{
			key: "profile",
			type: "group",
			label: (
				<div className="account-menu-header">
					<strong>{user.displayName}</strong>
					<span>{roleText}</span>
				</div>
			),
		},
		{ type: "divider" },
		...(isDesktop
			? [
					{
						key: "update",
						icon: <IconRefresh size={15} />,
						label: updating ? "正在检查更新…" : updateLabel,
						onClick: () => void checkDesktopUpdate(),
					},
				]
			: []),
		...(!user.localBypass
			? [
					{
						key: "password",
						icon: <IconKey size={15} />,
						label: "修改密码",
						onClick: () => setPasswordOpen(true),
					},
				]
			: []),
		{
			key: "help",
			icon: <IconHelpCircle size={15} />,
			label: (
				<a href="/help/" target="_blank" rel="noopener noreferrer">
					操作手册与帮助
				</a>
			),
		},
		{
			key: "source",
			icon: <IconCode size={15} />,
			label: (
				<a href={RELEASE_SOURCE_URL} target="_blank" rel="noopener noreferrer">
					获取源码（AGPL-3.0）
				</a>
			),
		},
		{ type: "divider" },
		{
			key: "logout",
			icon: <IconLogout size={15} />,
			label: "退出登录",
			danger: true,
			onClick: () => void onLogout(),
		},
	];

	return (
		<div className="account-control">
			<Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
				<button type="button" className="account-trigger" aria-label={`账号菜单：${user.displayName}`}>
					<span className="account-avatar" aria-hidden="true">
						{avatarLetter}
					</span>
					<span className="account-trigger-name">{user.displayName}</span>
					<IconChevronDown size={14} />
				</button>
			</Dropdown>
			{!user.localBypass && <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />}
		</div>
	);
}

function ChangePasswordModal({ open, onClose }: { open: boolean; onClose(): void }) {
	const { message } = App.useApp();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [form] = Form.useForm<{ currentPassword: string; newPassword: string; confirmation: string }>();
	async function submit(values: { currentPassword: string; newPassword: string }) {
		setBusy(true);
		setError(null);
		try {
			await post("/api/auth/password", { currentPassword: values.currentPassword, newPassword: values.newPassword });
			message.success("密码已修改，其他登录会话已退出");
			onClose();
			form.resetFields();
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "密码修改失败");
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal
			title="修改自己的密码"
			open={open}
			onCancel={() => {
				setError(null);
				form.resetFields();
				onClose();
			}}
			onOk={() => form.submit()}
			confirmLoading={busy}
			destroyOnHidden
		>
			<Form name="change-own-password" form={form} layout="vertical" onFinish={(values) => void submit(values)}>
				<Form.Item name="currentPassword" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
					<Input.Password autoComplete="current-password" />
				</Form.Item>
				<Form.Item
					name="newPassword"
					label="新密码"
					rules={[{ required: true }, { min: 12, max: 1024, message: "新密码需为 12–1024 位" }]}
				>
					<Input.Password autoComplete="new-password" />
				</Form.Item>
				<Form.Item
					name="confirmation"
					label="确认新密码"
					dependencies={["newPassword"]}
					rules={[
						{ required: true },
						({ getFieldValue }) => ({
							validator: (_, value) =>
								value === getFieldValue("newPassword")
									? Promise.resolve()
									: Promise.reject(new Error("两次新密码不一致")),
						}),
					]}
				>
					<Input.Password autoComplete="new-password" />
				</Form.Item>
			</Form>
			{error && <Alert type="error" showIcon title={error} />}
		</Modal>
	);
}
