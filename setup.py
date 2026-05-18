from setuptools import find_packages, setup


def _read_requirements(path: str = "requirements.txt") -> list[str]:
    """Non-comment, non-empty lines only (Frappe is provided by the bench)."""
    try:
        with open(path, encoding="utf-8") as f:
            return [
                line.partition("#")[0].strip()
                for line in f.read().splitlines()
                if line.partition("#")[0].strip()
            ]
    except OSError:
        return []


from chat import __version__ as version

setup(
    name="chat",
    version=version,
    description="Real-time chat for Frappe sites: rooms, messages, guests, and desk integration.",
    author="martinawatsica10",
    author_email="martinawatsica@outlook.com",
    url="https://github.com/martinawatsica10/chat",
    packages=find_packages(),
    zip_safe=False,
    include_package_data=True,
    install_requires=_read_requirements(),
)
