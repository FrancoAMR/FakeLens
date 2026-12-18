"""Verify live cgroups and isolation without printing container environment."""
import json
import subprocess


def run(*args):
    return subprocess.check_output(args, text=True).strip()


for service, memory, cpu in (("api", 1024, 800000000), ("caddy", 256, 200000000)):
    container = run("docker", "ps", "-q", "-f", "label=com.docker.compose.project=fakelens",
                    "-f", "label=com.docker.compose.service=" + service)
    if not container or "\n" in container:
        raise SystemExit(f"{service}: se esperaba una réplica")
    info = json.loads(run("docker", "inspect", container))[0]
    limits = info["HostConfig"]
    checks = {
        "memoria": limits["Memory"] == memory * 1024**2,
        "CPU": limits["NanoCpus"] == cpu,
        "PID": limits["PidsLimit"] == 128,
        "IP privada": any(n["IPAddress"] == ("172.30.91.3" if service == "api" else "172.30.91.2")
                          for n in info["NetworkSettings"]["Networks"].values()),
        "salud": info["State"]["Health"]["Status"] == "healthy",
        "logs": limits["LogConfig"]["Config"].get("max-size") == "10m",
    }
    if service == "api":
        checks["puerto privado"] = not limits.get("PortBindings")
        checks["sin root"] = info["Config"]["User"] == "10001:10001"
        checks["solo lectura"] = limits["ReadonlyRootfs"]
    else:
        checks["puertos web"] = set(limits["PortBindings"]) == {"80/tcp", "443/tcp"}
    for key, expected in (("memory.max", memory * 1024**2), ("pids.max", 128)):
        checks[key] = run("docker", "exec", container, "cat", "/sys/fs/cgroup/" + key) == str(expected)
    quota, period = run("docker", "exec", container, "cat", "/sys/fs/cgroup/cpu.max").split()
    checks["cpu.max"] = quota != "max" and int(quota) * 10**9 == cpu * int(period)
    failed = [key for key, ok in checks.items() if not ok]
    if failed:
        raise SystemExit(service + ": revisar " + ", ".join(failed))
    print(service + ": límites y aislamiento correctos")
