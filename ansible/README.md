# SentinelOps Ansible

`site.yml` configures the existing SentinelOps Azure Linux VM. It verifies Docker and the three running application containers, installs the root-owned `/usr/local/sbin/sentinelops-status` command, and ensures Docker starts at boot. The status command reports container state and health.

## Architecture

```mermaid
flowchart LR
    Controller["Ubuntu / WSL2<br/>Ansible Core"] -->|SSH| VM["Azure Linux VM<br/>systemd"]
    VM --> Compose["Docker Compose"]
    Compose --> Frontend["React and Nginx"]
    Compose --> Backend["Node.js and Express"]
    Compose --> Database["MySQL"]
```

Ansible runs on the controller. The VM runs the application under Docker Compose. The playbook uses built-in Ansible modules and renders the status command from `templates/status.py.j2`.

## Install the controller tools

Use Ubuntu or Ubuntu on WSL2 with Python 3.12–3.14, OpenSSH, and `python3-venv`. The kit requires `ansible-core` 2.21.x. The managed VM needs Linux with systemd, Python at `/usr/bin/python3`, Docker at `/usr/bin/docker`, an active `docker.service`, and the Docker Compose plugin. [Ansible Core support matrix](https://docs.ansible.com/projects/ansible-core/2.21/reference_appendices/release_and_maintenance.html)

Install the Ubuntu controller tools if they are missing.

```bash
sudo apt update
sudo apt install -y python3-venv openssh-client
```

Create the virtual environment from the repository root.

```bash
cd ansible
python3 --version
python3 -m venv ~/.venvs/sentinelops
source ~/.venvs/sentinelops/bin/activate
python -m pip install -r requirements.txt
ansible --version
```

Activate the environment again in each new shell.

## Prepare SSH and inventory

Obtain the approved SSH route, an authorized VM account with passwordless sudo, and the trusted server fingerprint. Verify the fingerprint through the VM owner and add the matching server key to your local known-hosts file. Configure the `sentinel-azure` alias in the controller’s `~/.ssh/config` with your approved values.

```sshconfig
Host sentinel-azure
    HostName VM_HOST_OR_DNS
    User VM_SSH_USER
    Port 22
    IdentityFile ~/.ssh/sentinelops
    IdentitiesOnly yes
    ForwardAgent no
    StrictHostKeyChecking yes
```

If your key is passphrase-protected, load it into your local SSH agent. Start an agent first if your shell does not already have one.

```bash
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/sentinelops
```

Check access and list the container names.

```bash
ssh sentinel-azure 'sudo -n whoami'
ssh sentinel-azure 'sudo -n /usr/bin/docker container ls --format "table {{.Names}}	{{.Image}}	{{.Status}}"'
cp -n -- inventory.example.yml inventory.yml
```

Expect `root` from the sudo check. Replace the three `REPLACE_*` values in the local `inventory.yml` with the exact Docker container names for the frontend, backend, and MySQL. Keep SSH keys, credentials, real addresses, private inventory, and raw evaluation logs outside the repository.

## Validate, preview, and apply

Run these commands from `ansible/` with the virtual environment active.

```bash
ansible-inventory -i inventory.yml --graph
ansible -i inventory.yml sentinel -m ansible.builtin.ping
ansible -i inventory.yml sentinel --become -m ansible.builtin.command -a whoami
ansible-playbook -i inventory.yml site.yml --syntax-check
ansible-playbook -i inventory.yml site.yml --check --diff
```

Expect one host, `pong`, and `root`. Review the preview and obtain approval before applying. If the first run passes and the status command reports all three containers healthy, repeat the application command to verify idempotence.

```bash
ansible-playbook -i inventory.yml site.yml
ssh sentinel-azure 'sudo -n /usr/local/sbin/sentinelops-status'
ssh sentinel-azure 'systemctl is-active docker.service && systemctl is-enabled docker.service'
ansible-playbook -i inventory.yml site.yml
```

These commands use passwordless sudo. Check the second recap for `changed=0`, `failed=0`, and `unreachable=0`.

## Verified Azure execution

On 1 January 2027, Ansible Core 2.21.7 ran from Ubuntu WSL2 with Python 3.14.4 against the existing Ubuntu 24.04 VM. The VM used Python 3.12.3 and Docker Compose `2.40.3+ds1-0ubuntu1~24.04.1`.

| Run | OK | Changed | Unreachable | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: |
| Check mode with diff | 9 | 1 predicted | 0 | 0 | 5 |
| First apply | 11 | 1 | 0 | 0 | 3 |
| Second apply | 14 | 0 | 0 | 0 | 0 |

The first apply installed the status command with owner `root:root` and mode `0750`. The second apply confirmed idempotence. Docker was active and enabled before and after both runs. All three containers remained running and healthy with identical container IDs, start times, and restart counts. The public dashboard entry page and its JavaScript and CSS each returned HTTP 200 in a read-only smoke test.
