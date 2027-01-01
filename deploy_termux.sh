#!/usr/bin/env bash
set -euo pipefail

# Переходим в папку, где расположен сам скрипт
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

DEFAULT_REPO_NAME="apex-dh-29"
REPO_DESC="APEX DH-29 // Roseline Stage — 3D Downhill MTB Browser Game"

echo "=========================================="
echo "  APEX DH-29 — Деплой на GitHub Pages"
echo "=========================================="
echo ""

# 1. Проверка среды и зависимостей
MISSING_DEPS=()
command -v git >/dev/null 2>&1 || MISSING_DEPS+=("git")
command -v gh  >/dev/null 2>&1 || MISSING_DEPS+=("gh")

if [ ${#MISSING_DEPS[@]} -gt 0 ]; then
  if command -v pkg >/dev/null 2>&1; then
    echo "[*] Обнаружен Termux. Устанавливаю недостающие пакеты: ${MISSING_DEPS[*]}..."
    pkg update -y && pkg install -y git gh
  else
    echo "[!] Не найдены обязательные зависимости: ${MISSING_DEPS[*]}"
    echo "    Пожалуйста, установите git и GitHub CLI (gh) с помощью пакетного менеджера вашей системы:"
    echo "    - Ubuntu/Debian: sudo apt update && sudo apt install -y git gh"
    echo "    - macOS (Homebrew): brew install git gh"
    echo "    - Arch Linux: sudo pacman -S git github-cli"
    echo "    После установки запустите скрипт снова: bash deploy_termux.sh"
    exit 1
  fi
fi

echo "[✓] Зависимости готовы (git, gh)."

# 2. Авторизация в GitHub
if ! gh auth status >/dev/null 2>&1; then
  echo ""
  echo "[*] Вы ещё не авторизованы в GitHub CLI."
  echo "    Сейчас откроется авторизация через браузер (HTTPS)."
  echo "    Скопируйте одноразовый код, который появится ниже, и подтвердите вход в браузере."
  echo ""
  gh auth login --hostname github.com --git-protocol https --web
fi

# Настройка git credential helper, чтобы git push работал без ввода паролей
gh auth setup-git >/dev/null 2>&1 || gh auth setup-git

# 3. Определение логина GitHub
GH_USER="$(gh api user -q .login)"
if [ -z "$GH_USER" ]; then
  echo "[!] Не удалось получить логин GitHub. Проверьте авторизацию командой: gh auth status"
  exit 1
fi
echo "[✓] Вы вошли как: ${GH_USER}"

# 4. Выбор имени репозитория (CLI-аргумент или интерактивно с дефолтом)
if [ $# -ge 1 ] && [ -n "${1:-}" ]; then
  REPO_NAME="$1"
else
  read -r -p "Введите имя репозитория [${DEFAULT_REPO_NAME}]: " INPUT_REPO || true
  REPO_NAME="${INPUT_REPO:-$DEFAULT_REPO_NAME}"
fi

# Валидация имени репозитория
if [[ ! "$REPO_NAME" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo "[!] Некорректное имя репозитория: '${REPO_NAME}'."
  echo "    Разрешены только латинские буквы, цифры, точка (.), дефис (-) и подчёркивание (_)."
  exit 1
fi

PAGES_URL="https://${GH_USER}.github.io/${REPO_NAME}/"
REPO_URL="https://github.com/${GH_USER}/${REPO_NAME}"

echo "[*] Целевой репозиторий: ${GH_USER}/${REPO_NAME}"

# 5. Гарантия наличия .nojekyll и инициализация Git
if [ ! -f ".nojekyll" ]; then
  touch .nojekyll
  echo "[*] Создан файл .nojekyll"
fi

if [ ! -d ".git" ]; then
  echo "[*] Инициализация Git-репозитория (ветка main)..."
  git init -b main
else
  git branch -M main
fi

# Локальная настройка user.name и user.email, если они не заданы
if [ -z "$(git config user.name || true)" ]; then
  git config --local user.name "$GH_USER"
  echo "[*] Установлен git user.name: ${GH_USER}"
fi

if [ -z "$(git config user.email || true)" ]; then
  git config --local user.email "${GH_USER}@users.noreply.github.com"
  echo "[*] Установлен git user.email: ${GH_USER}@users.noreply.github.com"
fi

# 6. Индексация и идемпотентный коммит
git add -A
if git diff --cached --quiet; then
  echo "[✓] Новых изменений для коммита нет."
else
  git commit -m "Deploy APEX DH-29 to GitHub Pages"
  echo "[✓] Создан коммит: Deploy APEX DH-29 to GitHub Pages"
fi

# 7. Создание или обновление репозитория на GitHub
if gh repo view "${GH_USER}/${REPO_NAME}" >/dev/null 2>&1; then
  echo "[*] Репозиторий ${GH_USER}/${REPO_NAME} уже существует — обновляю ветку main..."
  REMOTE_URL="https://github.com/${GH_USER}/${REPO_NAME}.git"
  if git remote get-url origin >/dev/null 2>&1; then
    git remote set-url origin "$REMOTE_URL"
  else
    git remote add origin "$REMOTE_URL"
  fi
  if ! git push -u origin main; then
    echo "[!] История ветки main на GitHub отличается (повторный деплой из архива) — выполняю принудительное обновление..."
    git push -f -u origin main
  fi
else
  echo "[*] Создаю публичный репозиторий ${GH_USER}/${REPO_NAME} и загружаю файлы..."
  gh repo create "${GH_USER}/${REPO_NAME}" \
    --public \
    --description "$REPO_DESC" \
    --source=. \
    --remote=origin \
    --push
fi

# 8. Автоматическое включение GitHub Pages (ветка main, папка /)
echo "[*] Включаю GitHub Pages..."
if gh api -X POST "repos/${GH_USER}/${REPO_NAME}/pages" \
  -f build_type=legacy \
  -f "source[branch]=main" \
  -f "source[path]=/" >/dev/null 2>&1; then
  echo "[✓] GitHub Pages включены."
else
  # Если Pages уже включены (например, HTTP 409), аккуратно обновляем настройки
  if gh api -X PUT "repos/${GH_USER}/${REPO_NAME}/pages" \
    -f build_type=legacy \
    -f "source[branch]=main" \
    -f "source[path]=/" >/dev/null 2>&1; then
    echo "[✓] Настройки GitHub Pages обновлены."
  else
    echo "[!] Не удалось автоматически обновить статус GitHub Pages через API."
    echo "    Проверьте вкладку Settings -> Pages в репозитории (ветка main, папка /)."
  fi
fi

# 9. Установка homepage репозитория
gh repo edit "${GH_USER}/${REPO_NAME}" --homepage "$PAGES_URL" >/dev/null 2>&1 || true

# 10. Финальный вывод
echo ""
echo "=========================================="
echo "  ГОТОВО! APEX DH-29 опубликован"
echo "=========================================="
echo "  Репозиторий : ${REPO_URL}"
echo "  Сайт с игрой: ${PAGES_URL}"
echo "------------------------------------------"
echo "  Примечание: первая публикация GitHub Pages"
echo "  обычно занимает ~30–90 секунд."
echo "=========================================="
