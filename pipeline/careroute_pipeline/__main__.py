import sys

from .cli import main

# The guard matters on Windows: multiprocessing workers re-import the main module.
if __name__ == "__main__":
    sys.exit(main())
