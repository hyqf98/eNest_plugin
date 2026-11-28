#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <libgen.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <util.h>

static volatile sig_atomic_t stopping;
static void stop(int signal_number) { (void)signal_number; stopping = 1; }

int main(int argc, char **argv) {
    if (argc != 4 || argv[1][0] != '/') return 64;
    struct winsize size = { .ws_col = atoi(argv[2]), .ws_row = atoi(argv[3]) };
    int master;
    pid_t shell = forkpty(&master, NULL, NULL, &size);
    if (shell < 0) return 71;
    if (shell == 0) {
        close(3);
        char login_name[256];
        snprintf(login_name, sizeof(login_name), "-%s", basename(argv[1]));
        execl(argv[1], login_name, "-i", (char *)NULL);
        perror("login shell"); _exit(127);
    }
    struct sigaction action = { .sa_handler = stop };
    sigaction(SIGTERM, &action, NULL); sigaction(SIGHUP, &action, NULL);
    signal(SIGPIPE, SIG_IGN);
    fcntl(master, F_SETFL, O_NONBLOCK);
    unsigned char input[8192], output[8192], resize[4];
    size_t pending = 0, offset = 0, received = 0;
    while (!stopping) {
        struct pollfd pipes[] = {{0, pending ? 0 : POLLIN, 0}, {3, POLLIN, 0}, {master, POLLIN | (pending ? POLLOUT : 0), 0}};
        if (poll(pipes, 3, -1) < 0) { if (errno == EINTR) continue; break; }
        if (pipes[0].revents & (POLLHUP | POLLERR) || pipes[1].revents & (POLLHUP | POLLERR)) break;
        if (pipes[1].revents & POLLIN) {
            ssize_t count = read(3, resize + received, sizeof resize - received);
            if (count <= 0) break;
            received += count;
            if (received == sizeof resize) {
                size.ws_col = resize[0] * 256 + resize[1]; size.ws_row = resize[2] * 256 + resize[3];
                ioctl(master, TIOCSWINSZ, &size); received = 0;
            }
        }
        if (pipes[0].revents & POLLIN) {
            ssize_t count = read(0, input, sizeof input);
            if (count <= 0) break;
            pending = (size_t)count; offset = 0;
        }
        if (pending && pipes[2].revents & POLLOUT) {
            ssize_t count = write(master, input + offset, pending);
            if (count > 0) { offset += count; pending -= count; }
            else if (errno != EAGAIN && errno != EINTR) break;
        }
        if (pipes[2].revents & (POLLIN | POLLHUP | POLLERR)) {
            ssize_t count = read(master, output, sizeof output);
            if (count <= 0) { if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue; break; }
            for (ssize_t sent = 0; sent < count && !stopping;) {
                ssize_t part = write(1, output + sent, count - sent);
                if (part > 0) sent += part;
                else if (errno != EINTR) stopping = 1;
            }
        }
    }
    pid_t foreground = tcgetpgrp(master);
    if (foreground > 0 && foreground != shell) kill(-foreground, SIGHUP);
    close(master); kill(-shell, SIGHUP);
    int status = 0;
    for (int attempt = 0; attempt < 25; attempt++) {
        if (waitpid(shell, &status, WNOHANG) == shell) return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
        usleep(10000);
    }
    kill(-shell, SIGKILL); waitpid(shell, &status, 0);
    return 128 + SIGKILL;
}
